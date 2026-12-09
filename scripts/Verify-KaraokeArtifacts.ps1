param(
  [string]$PcDirectory='release/karaoke-v2-pc/win-unpacked',
  [string]$OutputDirectory='release',
  [string]$ArtifactSuffix='karaoke-local'
)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
$taskPackage=Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw -Encoding utf8 | ConvertFrom-Json
$taskApk=Join-Path $taskRoot 'android/app/build/outputs/apk/release/app-release.apk'
if((Get-Item -LiteralPath $taskApk).Length -ge 512MB){throw 'APK exceeds the existing updater download limit'}
$taskPc=Join-Path $taskRoot $PcDirectory
$taskOutput=Join-Path $taskRoot $OutputDirectory
if(!(Test-Path -LiteralPath $taskOutput)){New-Item -ItemType Directory -Path $taskOutput | Out-Null}
$taskModels=@{
  'karaoke-models/vocals.fp16.onnx'='24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668'
  'karaoke-models/accompaniment.fp16.onnx'='d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0'
  'karaoke-models/swift-f0-v0.1.1.onnx'='fa91bb45512b90339cf4b00a599ba8fe3a253c46419fcfe6b46df77a8a8336a5'
  'karaoke-asr/tiny-encoder.int8.onnx'='d24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434'
  'karaoke-asr/tiny-decoder.int8.onnx'='d2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925'
  'karaoke-asr/tiny-tokens.txt'='b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskZip=[System.IO.Compression.ZipFile]::OpenRead($taskApk)
try{
  foreach($taskPair in $taskModels.GetEnumerator()){
    $taskEntry=$taskZip.GetEntry('assets/zenix/'+$taskPair.Key)
    if(!$taskEntry){throw ('APK model missing: '+$taskPair.Key)}
    $taskStream=$taskEntry.Open();$taskHash=[System.Security.Cryptography.SHA256]::Create()
    try{$taskActual=([BitConverter]::ToString($taskHash.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}
    finally{$taskStream.Dispose();$taskHash.Dispose()}
    if($taskActual -ne $taskPair.Value){throw ('APK model corrupt: '+$taskPair.Key)}
    if((Get-FileHash -LiteralPath (Join-Path $taskPc ('resources/'+$taskPair.Key)) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskPair.Value){throw ('PC model corrupt: '+$taskPair.Key)}
  }
  foreach($taskAbi in @('arm64-v8a','armeabi-v7a','x86','x86_64')){
    foreach($taskLib in @('libonnxruntime.so','libsherpa-onnx-jni.so')){
      if(!$taskZip.GetEntry("lib/$taskAbi/$taskLib")){throw "APK native runtime missing: $taskAbi/$taskLib"}
    }
  }
}finally{$taskZip.Dispose()}
$env:JAVA_HOME=Join-Path $env:ProgramFiles 'Android/Android Studio/jbr'
$taskBuildTools=Join-Path $env:LOCALAPPDATA 'Android/Sdk/build-tools/37.0.0'
$taskCert=(& (Join-Path $taskBuildTools 'apksigner.bat') verify --print-certs $taskApk | Out-String)
if($LASTEXITCODE -ne 0 -or !$taskCert.Contains('b40080130e2186eba857ea2778350b88fe896c33cc9e0116493022e5adb8514a')){throw 'APK release certificate mismatch'}
$taskBadging=(& (Join-Path $taskBuildTools 'aapt.exe') dump badging $taskApk | Select-String '^package:' | Out-String)
if(!$taskBadging.Contains("name='com.zenix.musicplayer'") -or !$taskBadging.Contains("versionCode='$($taskPackage.zenixBuild)'") -or !$taskBadging.Contains("versionName='$($taskPackage.version)'")){throw 'APK identity mismatch'}
$taskOld=Join-Path $taskRoot 'release/Zenix-Android-1.4.0-r71.apk'
if(!(Test-Path -LiteralPath $taskOld)){throw 'Previous signed package unavailable for certificate comparison'}
$taskOldCert=(& (Join-Path $taskBuildTools 'apksigner.bat') verify --print-certs $taskOld | Out-String)
if($LASTEXITCODE -ne 0 -or !$taskOldCert.Contains('b40080130e2186eba857ea2778350b88fe896c33cc9e0116493022e5adb8514a')){throw 'Previous APK certificate mismatch'}
$taskTarget=Join-Path $taskOutput "Zenix-Android-$($taskPackage.version)-r$($taskPackage.zenixBuild)-$ArtifactSuffix.apk"
if(Test-Path -LiteralPath $taskTarget){throw 'Local artifact already exists; verify the previous receipt instead of overwriting it'}
Copy-Item -LiteralPath $taskApk -Destination $taskTarget
$taskReport=@{passed=$true;build=$taskPackage.zenixBuild;apk=$taskTarget;apkBytes=(Get-Item -LiteralPath $taskTarget).Length;apkSha256=(Get-FileHash -LiteralPath $taskTarget -Algorithm SHA256).Hash.ToLowerInvariant();pcDirectory=$taskPc;modelsVerifiedPerPlatform=$taskModels.Count;nativeAbis=4;originalAndroidSignature=$true;comparedWithPreviousApk=$true;uploaded=$false;physicalDeviceTested=$false}
$taskReport | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $taskOutput "karaoke-v2-artifacts-r$($taskPackage.zenixBuild).json") -Encoding utf8
if($OutputDirectory -eq 'release'){
  $taskReport | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $taskOutput 'karaoke-v2-artifacts.json') -Encoding utf8
}
$taskReport | ConvertTo-Json -Compress
