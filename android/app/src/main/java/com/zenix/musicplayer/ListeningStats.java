package com.zenix.musicplayer;

import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import org.json.*;
import java.text.*;
import java.util.*;

final class ListeningStats extends SQLiteOpenHelper {
    ListeningStats(Context context){super(context,"listening-stats.db",null,2);}
    @Override public void onCreate(SQLiteDatabase db){db.execSQL("CREATE TABLE listening(day TEXT NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,artist TEXT NOT NULL,seconds REAL NOT NULL,plays INTEGER NOT NULL,PRIMARY KEY(day,id))");db.execSQL("CREATE TABLE meta(startedAt INTEGER NOT NULL)");db.execSQL("INSERT INTO meta VALUES(?)",new Object[]{System.currentTimeMillis()});createHours(db);}
    private static void createHours(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS listening_hours(day TEXT NOT NULL, hour INTEGER NOT NULL, seconds REAL NOT NULL, plays INTEGER NOT NULL, PRIMARY KEY(day, hour))");
    }
    @Override public void onUpgrade(SQLiteDatabase db,int oldVersion,int newVersion){if(oldVersion < 2) createHours(db);}
    static String day(long now){return new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).format(new Date(now));}
    synchronized void record(JSONObject track,double seconds,int plays,long now)throws Exception {
        if(track==null||!Double.isFinite(seconds)||seconds<0||seconds>20||plays<0||plays>1)throw new Exception("聆听记录无效");
        String title=track.optString("title"),artist=track.optString("artist"),id=MusicSources.sha(java.text.Normalizer.normalize(title+"\u0000"+artist,java.text.Normalizer.Form.NFKC).toLowerCase(Locale.ROOT)).substring(0,24),date=day(now);
        SQLiteDatabase db=getWritableDatabase();db.beginTransaction();try{db.execSQL("INSERT OR IGNORE INTO listening VALUES(?,?,?,?,0,0)",new Object[]{date,id,title.substring(0,Math.min(300,title.length())),artist.substring(0,Math.min(300,artist.length()))});db.execSQL("UPDATE listening SET seconds=seconds+?,plays=plays+? WHERE day=? AND id=?",new Object[]{seconds,plays,date,id});
            Calendar local = Calendar.getInstance();
            local.setTimeInMillis(now);
            int hour = local.get(Calendar.HOUR_OF_DAY);
            db.execSQL("INSERT OR IGNORE INTO listening_hours VALUES(?,?,0,0)",new Object[]{date,hour});
            db.execSQL("UPDATE listening_hours SET seconds=seconds+?,plays=plays+? WHERE day=? AND hour=?",new Object[]{seconds,plays,date,hour});
            local.add(Calendar.DATE,-365);
            String cutoff=day(local.getTimeInMillis());
            db.execSQL("DELETE FROM listening WHERE day<?",new Object[]{cutoff});
            db.execSQL("DELETE FROM listening_hours WHERE day<?",new Object[]{cutoff});
            db.setTransactionSuccessful();}finally{db.endTransaction();}
    }
    synchronized JSONObject exportAll()throws Exception{SQLiteDatabase db=getReadableDatabase();JSONObject tracks=new JSONObject(),days=new JSONObject();long started;try(Cursor c=db.rawQuery("SELECT startedAt FROM meta",null)){c.moveToFirst();started=c.getLong(0);}try(Cursor c=db.rawQuery("SELECT day,id,title,artist,seconds,plays FROM listening ORDER BY day,id",null)){while(c.moveToNext()){String date=c.getString(0),id=c.getString(1);Json.put(tracks,id,Json.obj("title",c.getString(2),"artist",c.getString(3)));JSONObject day=days.optJSONObject(date);if(day==null){day=Json.obj("date",date,"tracks",new JSONObject());Json.put(days,date,day);}Json.put(day.getJSONObject("tracks"),id,Json.obj("seconds",c.getDouble(4),"plays",c.getInt(5))); }}
        try (Cursor c=db.rawQuery("SELECT day,hour,seconds,plays FROM listening_hours",null)) {
            while (c.moveToNext()) {
                JSONObject day=days.getJSONObject(c.getString(0));
                if (!day.has("hours")) day.put("hours",new JSONObject()).put("hourPlays",new JSONObject());
                String hour=Integer.toString(c.getInt(1));
                day.getJSONObject("hours").put(hour,c.getDouble(2));
                day.getJSONObject("hourPlays").put(hour,c.getInt(3));
            }
        }
        return BackupFormat.stats(Json.obj("startedAt",started,"tracks",tracks,"days",days));}
    synchronized void replaceAll(JSONObject raw)throws Exception{JSONObject value=BackupFormat.stats(raw),tracks=value.getJSONObject("tracks"),days=value.getJSONObject("days");SQLiteDatabase db=getWritableDatabase();db.beginTransaction();try{db.execSQL("DELETE FROM listening_hours");db.execSQL("DELETE FROM listening");db.execSQL("DELETE FROM meta");db.execSQL("INSERT INTO meta VALUES(?)",new Object[]{value.getLong("startedAt")});for(Iterator<String> dates=days.keys();dates.hasNext();){String date=dates.next();
            JSONObject day=days.getJSONObject(date), items=day.getJSONObject("tracks");
            JSONObject hours=day.optJSONObject("hours"), counts=day.optJSONObject("hourPlays");
            for (int h=0; h<24; h++) {
                String key=Integer.toString(h);
                if ((hours==null || !hours.has(key)) && (counts==null || !counts.has(key))) continue;
                db.execSQL("INSERT INTO listening_hours VALUES(?,?,?,?)",new Object[]{
                    date,h,hours==null?0:hours.optDouble(key,0),counts==null?0:counts.optInt(key,0)});
            }
            for(Iterator<String> ids=items.keys();ids.hasNext();){String id=ids.next();JSONObject item=items.getJSONObject(id),track=tracks.getJSONObject(id);db.execSQL("INSERT INTO listening VALUES(?,?,?,?,?,?)",new Object[]{date,id,track.getString("title"),track.getString("artist"),item.getDouble("seconds"),item.getInt("plays")});}}db.setTransactionSuccessful();}finally{db.endTransaction();}}
    synchronized JSONObject query(String from,String to)throws Exception {
        if(!from.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")||!to.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")||from.compareTo(to)>0)throw new Exception("统计时间范围无效");SQLiteDatabase db=getReadableDatabase();String[] range={from,to};long started;
        try(Cursor c=db.rawQuery("SELECT startedAt FROM meta",null)){c.moveToFirst();started=c.getLong(0);}
        JSONObject result=Json.obj("startedAt",started,"from",from,"to",to);
        try(Cursor c=db.rawQuery("SELECT COALESCE(SUM(seconds),0),COALESCE(SUM(plays),0),COUNT(DISTINCT id),COUNT(DISTINCT CASE WHEN seconds>0 THEN day END) FROM listening WHERE day>=? AND day<=?",range)){c.moveToFirst();Json.put(result,"seconds",c.getDouble(0));Json.put(result,"plays",c.getInt(1));Json.put(result,"uniqueTracks",c.getInt(2));Json.put(result,"activeDays",c.getInt(3));}
        JSONArray songs=new JSONArray(),artists=new JSONArray(),days=new JSONArray();
        try(Cursor c=db.rawQuery("SELECT title,artist,SUM(seconds),SUM(plays) FROM listening WHERE day>=? AND day<=? GROUP BY id ORDER BY SUM(seconds) DESC LIMIT 10",range)){while(c.moveToNext())songs.put(Json.obj("title",c.getString(0),"artist",c.getString(1),"seconds",c.getDouble(2),"plays",c.getInt(3)));}
        try(Cursor c=db.rawQuery("SELECT artist,SUM(seconds),SUM(plays) FROM listening WHERE day>=? AND day<=? GROUP BY artist ORDER BY SUM(seconds) DESC LIMIT 10",range)){while(c.moveToNext())artists.put(Json.obj("name",c.getString(0).isEmpty()?"未知歌手":c.getString(0),"seconds",c.getDouble(1),"plays",c.getInt(2)));}
        try(Cursor c=db.rawQuery("SELECT day,SUM(seconds),SUM(plays) FROM listening WHERE day>=? AND day<=? GROUP BY day ORDER BY day",range)){while(c.moveToNext())days.put(Json.obj("date",c.getString(0),"seconds",c.getDouble(1),"plays",c.getInt(2)));}
        double[] totals = new double[24];
        try(Cursor c=db.rawQuery("SELECT hour,SUM(seconds) FROM listening_hours WHERE day>=? AND day<=? GROUP BY hour",range)){
            while(c.moveToNext()) totals[c.getInt(0)] = c.getDouble(1);
        }
        int peak=-1, current=0, longest=0;
        JSONArray hours=new JSONArray();
        for(int h=0;h<24;h++){
            hours.put(totals[h]);
            if(totals[h]>(peak<0?0:totals[peak])) peak=h;
        }
        double weekdays=0, weekends=0;
        JSONObject best=null;
        SimpleDateFormat calendarDay=new SimpleDateFormat("yyyy-MM-dd",Locale.ROOT);
        calendarDay.setTimeZone(TimeZone.getTimeZone("UTC"));
        long previous=-1;
        for(int i=0;i<days.length();i++){
            JSONObject row=days.getJSONObject(i);
            double duration=row.getDouble("seconds");
            if(duration<=0) continue;
            long stamp=calendarDay.parse(row.getString("date")).getTime();
            current=stamp-previous==86400000L?current+1:1;
            previous=stamp;
            longest=Math.max(current,longest);
            if(best==null||duration>best.getDouble("seconds")) best=row;
            int weekday=calendarDay.getCalendar().get(Calendar.DAY_OF_WEEK);
            if(weekday==Calendar.SATURDAY||weekday==Calendar.SUNDAY) weekends+=duration;
            else weekdays+=duration;
        }
        Json.put(result,"hours",hours);
        Json.put(result,"peakHour",peak<0?JSONObject.NULL:peak);
        Json.put(result,"peakDay",best==null?JSONObject.NULL:best);
        Json.put(result,"longestStreak",longest);
        Json.put(result,"currentStreak",current);
        Json.put(result,"weekdaySeconds",weekdays);
        Json.put(result,"weekendSeconds",weekends);
        Json.put(result,"topTracks",songs);Json.put(result,"topArtists",artists);Json.put(result,"days",days);return result;
    }
}
