package com.zenix.musicplayer;

import java.io.*;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.LongConsumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.Call;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Signed-size/hash-bound bytes only. APK identity validation remains with AppUpdates. */
final class UpdateDownload {
    static final long DEFAULT_SEGMENT_BYTES = 8L * 1024 * 1024;
    static final int DEFAULT_SEGMENT_RETRIES = 3;
    static final long DEFAULT_RETRY_DELAY_MS = 1500L;
    private static final class InvalidDownload extends IOException { InvalidDownload(String message) { super(message); } }
    private static final class RetryableDownload extends IOException { RetryableDownload(String message) { super(message); } }
    private static final Pattern RANGE = Pattern.compile("bytes ([0-9]+)-([0-9]+)/([0-9]+)");
    private static void active(BooleanSupplier cancelled) throws IOException {
        if (cancelled.getAsBoolean()) throw new InterruptedIOException("下载已取消");
    }
    private static void sleepAbortable(long ms, BooleanSupplier cancelled) throws IOException {
        if (ms <= 0) { active(cancelled); return; }
        long end = System.nanoTime() + ms * 1_000_000L;
        while (true) {
            active(cancelled);
            long leftNs = end - System.nanoTime();
            if (leftNs <= 0) return;
            try { Thread.sleep(Math.min(50L, Math.max(1L, leftNs / 1_000_000L))); }
            catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); throw new InterruptedIOException("下载已取消"); }
        }
    }
    private static IOException discard(File partial, String message) {
        if (partial.exists() && !partial.delete()) return new IOException(message + "；无法清理无效下载，请检查存储空间");
        return new IOException(message);
    }
    static void fetch(UpdateHttp http, String address, File partial, long expected, String sha256,
                      BooleanSupplier cancelled, Consumer<Call> register, LongConsumer progress) throws Exception {
        fetch(http, address, partial, expected, sha256, cancelled, register, progress,
            DEFAULT_SEGMENT_BYTES, DEFAULT_SEGMENT_RETRIES, DEFAULT_RETRY_DELAY_MS);
    }
    static void fetch(UpdateHttp http, String address, File partial, long expected, String sha256,
                      BooleanSupplier cancelled, Consumer<Call> register, LongConsumer progress,
                      long segmentSize, int maxSegmentRetries, long retryDelayMs) throws Exception {
        if (expected < 1 || expected > 512L * 1024 * 1024 || !sha256.matches("[a-f0-9]{64}")) throw new IOException("更新安装包声明无效");
        long chunkBytes = segmentSize > 0 ? segmentSize : DEFAULT_SEGMENT_BYTES;
        int segmentCount = (int) Math.max(1L, (expected + chunkBytes - 1) / chunkBytes);
        active(cancelled);
        long offset = partial.exists() ? partial.length() : 0;
        if (offset > expected) throw discard(partial,"已有下载超过声明大小，已清理，请重试");
        if (offset == expected) {
            if (hash(partial,cancelled).equals(sha256)) { progress.accept(expected); return; }
            throw discard(partial,"安装包校验失败，已清理，请重新下载");
        }
        long total = offset;
        progress.accept(total);
        int retriesLeft = segmentCount > 1 ? Math.max(0, maxSegmentRetries) : 0;
        while (total < expected) {
            active(cancelled);
            long segmentStart = total;
            long segmentEnd = Math.min(total + chunkBytes - 1, expected - 1);
            boolean bounded = segmentEnd < expected - 1;
            long expectedEnd = bounded ? segmentEnd : expected - 1;
            try {
                try (Response response = http.openDownload(address, total, bounded ? segmentEnd : -1L, cancelled, register)) {
                    active(cancelled);
                    int code = response.code();
                    if (code == 416) throw new InvalidDownload("服务器拒绝续传位置，已清理，请重新下载");
                    if (code == 429 || code == 502 || code == 503 || code == 504) {
                        throw new RetryableDownload("更新下载失败（HTTP " + code + "）");
                    }
                    if (code != 200 && code != 206) throw new IOException("更新下载失败（HTTP " + code + "）");
                    ResponseBody body = response.body();
                    if (body == null) throw new IOException("更新安装包为空");
                    String encoding = response.header("Content-Encoding");
                    if (encoding != null && !"identity".equalsIgnoreCase(encoding)) throw new InvalidDownload("安装包响应编码无效");
                    long segmentTargetSize;
                    if (code == 206) {
                        Matcher range = RANGE.matcher(response.header("Content-Range", ""));
                        boolean valid = false;
                        if (range.matches()) try {
                            valid = (bounded || total > 0)
                                && Long.parseLong(range.group(1)) == total
                                && Long.parseLong(range.group(2)) == expectedEnd
                                && Long.parseLong(range.group(3)) == expected;
                        } catch (NumberFormatException ignored) { /* Reject overflow. */ }
                        if (!valid) throw new InvalidDownload("服务器续传范围与发布记录不一致");
                        segmentTargetSize = expectedEnd + 1;
                    } else {
                        // A server may ignore Range; never append the full response.
                        total = 0;
                        progress.accept(0);
                        segmentTargetSize = expected;
                    }
                    long remaining = segmentTargetSize - total;
                    if (body.contentLength() >= 0 && body.contentLength() != remaining) throw new InvalidDownload("安装包大小与发布记录不一致");
                    try (InputStream input = body.byteStream(); OutputStream output = new FileOutputStream(partial, code == 206 && total > 0)) {
                        byte[] buffer = new byte[65536]; int count;
                        while (true) {
                            active(cancelled);
                            count = input.read(buffer);
                            active(cancelled);
                            if (count == -1) break;
                            if (count == 0) continue;
                            if (total + count > segmentTargetSize || total + count > expected) throw new InvalidDownload("安装包超过声明大小");
                            output.write(buffer, 0, count); total += count;
                            progress.accept(total);
                        }
                        output.flush();
                    }
                    active(cancelled);
                    if (total < segmentTargetSize) throw new RetryableDownload("安装包下载尚未完成，重试将继续下载");
                    if (segmentCount > 1) retriesLeft = Math.max(0, maxSegmentRetries);
                }
            } catch (InvalidDownload error) {
                throw discard(partial, error.getMessage());
            } catch (IOException error) {
                if (cancelled.getAsBoolean()) throw error;
                if (segmentCount > 1 && retriesLeft > 0) {
                    if (total > segmentStart) retriesLeft = Math.max(0, maxSegmentRetries);
                    if (retriesLeft > 0) {
                        retriesLeft--;
                        int attempt = Math.max(1, maxSegmentRetries - retriesLeft);
                        sleepAbortable(retryDelayMs * attempt, cancelled);
                        continue;
                    }
                }
                throw error;
            }
        }
        active(cancelled);
        // Truncated network responses retain useful bytes. The next attempt
        // validates the exact range and always hashes the entire final file.
        if (total != expected) throw new IOException("安装包下载尚未完成，重试将继续下载");
        if (!hash(partial,cancelled).equals(sha256)) throw discard(partial,"安装包校验失败，已清理，请重新下载");
    }
    private static String hash(File file, BooleanSupplier cancelled) throws Exception {
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try(InputStream input=new FileInputStream(file)) {
            byte[] buffer=new byte[65536]; int count;
            while((count=input.read(buffer))!=-1) { active(cancelled); digest.update(buffer,0,count); }
        }
        active(cancelled);
        StringBuilder text=new StringBuilder();for(byte value:digest.digest())text.append(String.format(Locale.ROOT,"%02x",value&255));return text.toString();
    }
}
