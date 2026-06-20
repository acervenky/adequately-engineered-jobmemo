# JobMemo — Download required libraries
# Run once from D:\job_ext:   .\setup.ps1

$ErrorActionPreference = 'Stop'
$libDir = Join-Path $PSScriptRoot 'lib'

if (-not (Test-Path $libDir)) {
    New-Item -ItemType Directory -Force $libDir | Out-Null
}

Write-Host "`nJobMemo — Library Setup" -ForegroundColor Cyan
Write-Host "============================`n"

$downloads = @(
    @{
        Name    = 'PDF.js (main)'
        Url     = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'
        OutFile = 'pdf.min.js'
    },
    @{
        Name    = 'PDF.js (worker)'
        Url     = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'
        OutFile = 'pdf.worker.min.js'
    },
    @{
        Name    = 'Mammoth.js (DOCX parser)'
        Url     = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js'
        OutFile = 'mammoth.browser.min.js'
    },
    @{
        Name    = 'Turndown (HTML → Markdown)'
        Url     = 'https://cdnjs.cloudflare.com/ajax/libs/turndown/7.1.2/turndown.min.js'
        OutFile = 'turndown.js'
    }
)

foreach ($item in $downloads) {
    $dest = Join-Path $libDir $item.OutFile
    Write-Host "  Downloading $($item.Name)..." -NoNewline
    try {
        Invoke-WebRequest -Uri $item.Url -OutFile $dest -UseBasicParsing
        $size = [math]::Round((Get-Item $dest).Length / 1KB, 1)
        Write-Host " OK ($($size) KB)" -ForegroundColor Green
    } catch {
        Write-Host " FAILED" -ForegroundColor Red
        Write-Host "    Error: $_" -ForegroundColor DarkRed
        Write-Host "    Manual download: $($item.Url)" -ForegroundColor DarkYellow
    }
}

# ─── Generate icons with Canvas via Node.js fallback ────────────────────────
Write-Host "`n  Generating icons..." -NoNewline

$iconScript = @'
const { createCanvas } = (() => {
  try { return require('canvas'); } catch { return null; }
})() || {};

// If canvas module not available, write minimal 1x1 placeholder PNGs
// Chrome will use default icon if these are invalid, but extension still loads.
const fs = require('fs');
const path = require('path');
const iconsDir = path.join(__dirname, 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir);

if (createCanvas) {
  [16, 32, 48, 128].forEach(size => {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    // Purple circle background
    ctx.fillStyle = '#6366f1';
    ctx.beginPath();
    ctx.arc(size/2, size/2, size/2, 0, Math.PI*2);
    ctx.fill();
    // White checkmark
    ctx.strokeStyle = 'white';
    ctx.lineWidth = size * 0.12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(size*0.28, size*0.5);
    ctx.lineTo(size*0.44, size*0.66);
    ctx.lineTo(size*0.72, size*0.34);
    ctx.stroke();
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), canvas.toBuffer('image/png'));
  });
  console.log('icons generated with canvas');
} else {
  // Minimal valid 1x1 purple PNG (8 bytes header + IHDR + IDAT + IEND)
  const png1x1 = Buffer.from([
    0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,
    0x00,0x00,0x00,0x0D,0x49,0x48,0x44,0x52,0x00,0x00,0x00,0x01,0x00,0x00,0x00,0x01,0x08,0x02,0x00,0x00,0x00,0x90,0x77,0x53,0xDE,
    0x00,0x00,0x00,0x0C,0x49,0x44,0x41,0x54,0x08,0xD7,0x63,0x60,0x60,0xF8,0xCF,0x00,0x00,0x00,0x02,0x00,0x01,0xE2,0x21,0xBC,0x33,
    0x00,0x00,0x00,0x00,0x49,0x45,0x4E,0x44,0xAE,0x42,0x60,0x82
  ]);
  [16,32,48,128].forEach(size => {
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), png1x1);
  });
  console.log('placeholder icons written (install npm canvas for proper icons)');
}
'@

$iconScriptPath = Join-Path $PSScriptRoot 'generate-icons.js'
$iconScript | Out-File -FilePath $iconScriptPath -Encoding UTF8

if (Get-Command node -ErrorAction SilentlyContinue) {
    try {
        node $iconScriptPath 2>&1 | Out-Null
        Write-Host " OK" -ForegroundColor Green
    } catch {
        Write-Host " Skipped (Node error)" -ForegroundColor Yellow
    }
} else {
    Write-Host " Skipped (Node.js not found — extension will use default icon)" -ForegroundColor Yellow
}

Remove-Item $iconScriptPath -ErrorAction SilentlyContinue

# ─── Summary ─────────────────────────────────────────────────────────────────
Write-Host "`n============================`n"
Write-Host "Setup complete!`n" -ForegroundColor Green
Write-Host "Next steps:"
Write-Host "  1. Open Chrome  ->  chrome://extensions"
Write-Host "  2. Enable 'Developer mode' (top-right toggle)"
Write-Host "  3. Click 'Load unpacked' and select:"
Write-Host "     $PSScriptRoot" -ForegroundColor Cyan
Write-Host "  4. Click the extension icon -> paste your Anthropic API key in Settings`n"
