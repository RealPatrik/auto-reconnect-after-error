# Jednoduchý testovací server, ktorý simuluje chyby (429, 503, text chyby…).
# Spustenie: powershell -ExecutionPolicy Bypass -File test/test-server.ps1 [-Port 8429]
# Potom otvor v Chrome http://localhost:8429/ a vyber scenár.
param(
    [int]$Port = 8429,
    [string]$LogFile = ''
)

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Testovací server beží na http://localhost:$Port/  (Ctrl+C ukončí)"

$counters = @{}

function Write-Log([string]$line) {
    $stamped = '{0}  {1}' -f (Get-Date -Format 'HH:mm:ss.fff'), $line
    Write-Host $stamped
    if ($LogFile) { Add-Content -Path $LogFile -Value $stamped -Encoding UTF8 }
}

function Send([System.Net.HttpListenerContext]$ctx, [int]$status, [string]$html, [hashtable]$headers = @{}) {
    $res = $ctx.Response
    $res.StatusCode = $status
    $res.Headers.Add('Cache-Control', 'no-store')
    foreach ($key in $headers.Keys) { $res.Headers.Add($key, $headers[$key]) }
    if ($html) {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($html)
        $res.ContentType = 'text/html; charset=utf-8'
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
        $res.ContentLength64 = 0
    }
    $res.Close()
}

function Page([string]$title, [string]$body) {
    return "<!doctype html><html lang='sk'><head><meta charset='utf-8'><title>$title</title>" +
        "<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px}</style>" +
        "</head><body>$body</body></html>"
}

$index = Page 'Auto Reconnect – test' @"
<h1>Auto Reconnect – testovacie scenáre</h1>
<p>Každý odkaz vráti chybu prvých <i>N</i> krát a potom normálnu stránku.</p>
<ul>
  <li><a href="/status/429?fails=5">HTTP 429 Too Many Requests (5×)</a></li>
  <li><a href="/status/503?fails=3">HTTP 503 Service Unavailable (3×)</a></li>
  <li><a href="/empty/429?fails=3">HTTP 429 s prázdnym telom – Chrome ukáže vlastnú chybovú stránku (3×)</a></li>
  <li><a href="/text?fails=4">HTTP 200, ale stránka hlási „Too Many Requests“ (4×)</a></li>
  <li><a href="/status/404?fails=3">HTTP 404 – nemá sa opakovať</a></li>
</ul>
<p><a href="/reset">Vynulovať počítadlá</a></p>
"@

try {
    while ($listener.IsListening) {
        $async = $listener.BeginGetContext($null, $null)
        while (-not $async.AsyncWaitHandle.WaitOne(500)) { }
        $ctx = $listener.EndGetContext($async)
        $url = $ctx.Request.Url
        $path = $url.AbsolutePath
        $fails = 0
        if ($url.Query -match 'fails=(\d+)') { $fails = [int]$Matches[1] }
        $key = $url.PathAndQuery

        if ($path -eq '/favicon.ico') { Send $ctx 404 ''; continue }
        if ($path -eq '/' ) { Send $ctx 200 $index; Write-Log "GET $key -> 200"; continue }
        if ($path -eq '/reset') {
            $counters.Clear()
            Send $ctx 302 '' @{ Location = '/' }
            Write-Log "GET $key -> counters reset"
            continue
        }

        $counters[$key] = 1 + [int]$counters[$key]
        $n = $counters[$key]
        $failing = $n -le $fails
        $ok = Page 'Hotovo' "<h1>Hotovo ✓</h1><p>Stránka sa načítala na $n. pokus.</p><p><a href='/'>Späť</a></p>"

        if ($path -match '^/(status|empty)/(\d{3})$') {
            $code = [int]$Matches[2]
            if ($failing -or $code -eq 404) {
                $body = if ($Matches[1] -eq 'empty') { '' } else {
                    Page "$code Error" "<h1>$code</h1><p>Simulovaná chyba, pokus $n z $fails.</p>"
                }
                Send $ctx $code $body @{ 'Retry-After' = '2' }
                Write-Log "GET $key -> $code ($n/$fails)"
            } else {
                Send $ctx 200 $ok
                Write-Log "GET $key -> 200 OK (request $n)"
            }
        } elseif ($path -eq '/text') {
            if ($failing) {
                Send $ctx 200 (Page 'Error' "<h1>Too Many Requests</h1><p>Please slow down. ($n/$fails)</p>")
                Write-Log "GET $key -> 200 with error text ($n/$fails)"
            } else {
                Send $ctx 200 $ok
                Write-Log "GET $key -> 200 OK (request $n)"
            }
        } else {
            Send $ctx 404 (Page 'Nenájdené' '<h1>404</h1>')
            Write-Log "GET $key -> 404"
        }
    }
} finally {
    $listener.Stop()
}
