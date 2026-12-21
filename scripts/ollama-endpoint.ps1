function Get-OllamaBaseUrl {
    if (-not $env:MENTOROS_OLLAMA_URL) { return "http://127.0.0.1:11434" }

    $uri = $null
    $loopbackHosts = @("127.0.0.1", "localhost", ([uri]"http://[::1]").Host)
    if (-not [uri]::TryCreate($env:MENTOROS_OLLAMA_URL, [UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -ne "http" -or $uri.Host -notin $loopbackHosts -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
        throw "MENTOROS_OLLAMA_URL must be an HTTP loopback base URL without credentials, a query, or a fragment."
    }
    return $env:MENTOROS_OLLAMA_URL.TrimEnd("/")
}
