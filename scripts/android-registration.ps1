function New-SvlAndroidRegistration {
    # Only the personal build machine has this Windows user key.
    $keyName = 'SubtitleVocabularyList.Android.Personal'
    if (-not [Security.Cryptography.CngKey]::Exists($keyName)) { return }
    $key = [Security.Cryptography.CngKey]::Open($keyName)
    $rsa = [Security.Cryptography.RSACng]::new($key)
    try {
        $requestId = [guid]::NewGuid().ToString('D')
        $data = [Text.Encoding]::UTF8.GetBytes("svl-android:$requestId")
        $signature = $rsa.SignData($data, [Security.Cryptography.HashAlgorithmName]::SHA256,
            [Security.Cryptography.RSASignaturePadding]::Pkcs1)
        return "$requestId.$([Convert]::ToBase64String($signature))"
    } finally {
        $rsa.Dispose()
        $key.Dispose()
    }
}
