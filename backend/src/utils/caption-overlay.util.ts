import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { logger } from './logger.js';

export interface CaptionOverlaySpec {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  pngPath?: string;
}

export interface RenderOverlaysResult {
  captions: (CaptionOverlaySpec & { pngPath: string })[];
  watermarkPngPath?: string;
}

/**
 * Renders crisp transparent RGBA PNG overlays for captions (including complex Bengali/Hindi Unicode)
 * and optional watermark text using Windows WPF/DirectWrite (`PresentationCore`).
 */
export async function renderCaptionPngOverlays(params: {
  captions: CaptionOverlaySpec[];
  watermark?: string;
  width: number;
  height: number;
  captionPosition: 'center' | 'bottom' | 'none';
  outputDir: string;
}): Promise<RenderOverlaysResult> {
  const { captions, watermark, width, height, captionPosition, outputDir } = params;
  const cleanWatermarkText = (watermark || '').trim();
  if (captions.length === 0 && !cleanWatermarkText) {
    return { captions: [] };
  }
  const effectivePosition: 'center' | 'bottom' =
    captionPosition === 'none' ? 'bottom' : captionPosition;
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const allText = captions.map((c) => c.text).join(' ');
  const hasIndic = /[\u0980-\u09FF\u0900-\u097F]/.test(allText);
  const captionFontFamily = hasIndic ? 'Nirmala UI' : 'Segoe Print';
  const captionFontSize =
    width >= 1600 ? (hasIndic ? 42 : 44) : width === height ? (hasIndic ? 40 : 42) : hasIndic ? 44 : 46;
  const captionLineHeight = Math.round(captionFontSize * 1.42);
  const wmFontSize = width >= 1600 ? 28 : 30;

  const manifest = {
    width,
    height,
    captionPosition: effectivePosition,
    captionFontFamily,
    captionFontSize,
    captionLineHeight,
    isIndic: hasIndic,
    watermark: cleanWatermarkText,
    watermarkFontSize: wmFontSize,
    watermarkPngPath: cleanWatermarkText ? path.join(outputDir, 'watermark.png') : '',
    captions: captions.map((c, idx) => ({
      id: c.id,
      text: c.text.trim(),
      pngPath: path.join(outputDir, `caption_${idx}.png`),
    })),
  };

  const manifestPath = path.join(outputDir, 'overlay_manifest.json');
  const scriptPath = path.join(outputDir, 'render_overlays.ps1');

  // Write UTF-8 with BOM so PowerShell 5.1 Get-Content -Encoding UTF8 / [IO.File]::ReadAllText decodes Bengali reliably
  fs.writeFileSync(manifestPath, `\uFEFF${JSON.stringify(manifest, null, 2)}`, 'utf-8');

  const psScript = `param([string]$ManifestPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase

$jsonText = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8)
$m = $jsonText | ConvertFrom-Json

$w = [int]$m.width
$h = [int]$m.height
$fontName = [string]$m.captionFontFamily
$fontSize = [double]$m.captionFontSize
$lineHeight = [double]$m.captionLineHeight
$pos = [string]$m.captionPosition
$isIndic = [bool]$m.isIndic

$fontStyle = if ($isIndic) { [System.Windows.FontStyles]::Normal } else { [System.Windows.FontStyles]::Italic }
$typeface = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily($fontName)),
  $fontStyle,
  [System.Windows.FontWeights]::SemiBold,
  [System.Windows.FontStretches]::Normal
)

$culture = if ($isIndic) { [System.Globalization.CultureInfo]::GetCultureInfo("bn-IN") } else { [System.Globalization.CultureInfo]::InvariantCulture }
$shadowBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(205, 0, 0, 0))
$sidePad = if ($w -gt $h) { 120 } else { 72 }
$maxTextWidth = [double]($w - ($sidePad * 2))

function Save-VisualPng([System.Windows.Media.DrawingVisual]$dv, [string]$outFile) {
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
  $stream = [System.IO.File]::Open($outFile, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  try {
    $enc.Save($stream)
  } finally {
    $stream.Close()
  }
}

foreach ($cap in $m.captions) {
  $dv = New-Object System.Windows.Media.DrawingVisual
  $dc = $dv.RenderOpen()

  $ftMain = New-Object System.Windows.Media.FormattedText(
    [string]$cap.text,
    $culture,
    [System.Windows.FlowDirection]::LeftToRight,
    $typeface,
    $fontSize,
    [System.Windows.Media.Brushes]::White,
    1.0
  )
  $ftMain.MaxTextWidth = $maxTextWidth
  $ftMain.TextAlignment = [System.Windows.TextAlignment]::Center
  $ftMain.LineHeight = $lineHeight

  $ftShadow = New-Object System.Windows.Media.FormattedText(
    [string]$cap.text,
    $culture,
    [System.Windows.FlowDirection]::LeftToRight,
    $typeface,
    $fontSize,
    $shadowBrush,
    1.0
  )
  $ftShadow.MaxTextWidth = $maxTextWidth
  $ftShadow.TextAlignment = [System.Windows.TextAlignment]::Center
  $ftShadow.LineHeight = $lineHeight

  $x = [double]$sidePad
  if ($pos -eq "bottom") {
    $bottomMargin = if ($h -gt $w) { 240.0 } else { 90.0 }
    $y = [Math]::Max(40.0, ($h - $bottomMargin - $ftMain.Height))
  } else {
    $y = [Math]::Max(40.0, (($h - $ftMain.Height) / 2.0))
  }

  foreach ($offset in @(@(-2,0), @(2,0), @(0,-2), @(0,2), @(2,3), @(-2,3))) {
    $ox = [double]($x + $offset[0])
    $oy = [double]($y + $offset[1])
    $dc.DrawText($ftShadow, (New-Object System.Windows.Point($ox, $oy)))
  }
  $dc.DrawText($ftMain, (New-Object System.Windows.Point($x, $y)))
  $dc.Close()

  Save-VisualPng $dv ([string]$cap.pngPath)
}

if (-not [string]::IsNullOrWhiteSpace([string]$m.watermark)) {
  $dvWm = New-Object System.Windows.Media.DrawingVisual
  $dcWm = $dvWm.RenderOpen()

  $wmTypeface = New-Object System.Windows.Media.Typeface(
    (New-Object System.Windows.Media.FontFamily("Segoe UI")),
    [System.Windows.FontStyles]::Italic,
    [System.Windows.FontWeights]::Medium,
    [System.Windows.FontStretches]::Normal
  )
  $wmBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(200, 255, 255, 255))
  $wmShadowBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(180, 0, 0, 0))
  $wmSize = [double]$m.watermarkFontSize

  $ftWm = New-Object System.Windows.Media.FormattedText(
    [string]$m.watermark,
    [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Windows.FlowDirection]::LeftToRight,
    $wmTypeface,
    $wmSize,
    $wmBrush,
    1.0
  )
  $ftWm.MaxTextWidth = [double]($w - 80)
  $ftWm.TextAlignment = [System.Windows.TextAlignment]::Center

  $ftWmShadow = New-Object System.Windows.Media.FormattedText(
    [string]$m.watermark,
    [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Windows.FlowDirection]::LeftToRight,
    $wmTypeface,
    $wmSize,
    $wmShadowBrush,
    1.0
  )
  $ftWmShadow.MaxTextWidth = [double]($w - 80)
  $ftWmShadow.TextAlignment = [System.Windows.TextAlignment]::Center

  $wmY = if ($pos -eq "bottom") { [double]($h - 110) } else { [double]($h * 0.72) }
  $dcWm.DrawText($ftWmShadow, (New-Object System.Windows.Point(42.0, ($wmY + 2.0))))
  $dcWm.DrawText($ftWm, (New-Object System.Windows.Point(40.0, $wmY)))
  $dcWm.Close()

  Save-VisualPng $dvWm ([string]$m.watermarkPngPath)
}
`;

  fs.writeFileSync(scriptPath, `\uFEFF${psScript}`, 'utf-8');

  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ManifestPath', manifestPath],
      { timeout: 60000 },
      (err, _stdout, stderr) => {
        if (err) {
          logger.error('[CaptionOverlay] WPF overlay render error:', stderr || err.message);
          reject(new Error(`Caption overlay render failed: ${stderr || err.message}`));
        } else {
          resolve();
        }
      }
    );
  });

  return {
    captions: manifest.captions.map((c, idx) => ({
      ...captions[idx],
      pngPath: c.pngPath,
    })),
    watermarkPngPath: manifest.watermarkPngPath && fs.existsSync(manifest.watermarkPngPath)
      ? manifest.watermarkPngPath
      : undefined,
  };
}

export type OutroChannelId = 'fisfisbangla' | 'rongintoon';

interface OutroCardPreset {
  cropTopRatio: number;
  cropHeightRatio: number;
  bgRgb: [number, number, number];
  accentRgb: [number, number, number];
  portraitWidthScale: number;
  ctaTitle: string;
  ctaAction: string;
  buildHandleLine: (customHandle?: string) => string;
}

const OUTRO_CARD_PRESETS: Record<OutroChannelId, OutroCardPreset> = {
  fisfisbangla: {
    cropTopRatio: 0.19,
    cropHeightRatio: 0.6,
    bgRgb: [11, 14, 18],
    accentRgb: [245, 196, 81],
    portraitWidthScale: 1.0,
    ctaTitle: 'তোমারও এমন একটা ফিসফিস আছে?',
    ctaAction: 'ইনবক্সে পাঠাও  •  নাম গোপন থাকবে',
    buildHandleLine: (customHandle) =>
      `ফলো করে রাখো  •  কাল রাত ৯টায় দেখা হবে   |   ${customHandle?.trim() || '@fisfisbangla'}`,
  },
  rongintoon: {
    cropTopRatio: 0.0,
    cropHeightRatio: 1.0,
    bgRgb: [13, 30, 26],
    accentRgb: [245, 196, 81],
    portraitWidthScale: 0.92,
    ctaTitle: 'এরকম আরও মজার কার্টুন গল্প পেতে',
    ctaAction: 'রঙিনটুন পেজটা ফলো, লাইক ও শেয়ার করুন!',
    buildHandleLine: (customHandle) =>
      `গল্প, আনন্দ আর কল্পনার রঙিন জগৎ   |   ${customHandle?.trim() || '@rongintoon'}`,
  },
};

/**
 * Composes a full-resolution outro end-card PNG from the selected channel cover image
 * (applying preset framing and adding Bengali Like/Follow/Share + handle CTA).
 */
export async function renderOutroCardPng(params: {
  coverPath: string;
  outputPath: string;
  width: number;
  height: number;
  handleText?: string;
  channel?: OutroChannelId;
}): Promise<string> {
  const {
    coverPath,
    outputPath,
    width,
    height,
    handleText = '',
    channel = 'fisfisbangla',
  } = params;
  const preset = OUTRO_CARD_PRESETS[channel] || OUTRO_CARD_PRESETS.fisfisbangla;
  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const manifestPath = path.join(outDir, 'outro_manifest.json');
  const scriptPath = path.join(outDir, 'render_outro.ps1');

  const manifest = {
    coverPath,
    outputPath,
    width,
    height,
    cropTopRatio: preset.cropTopRatio,
    cropHeightRatio: preset.cropHeightRatio,
    bgR: preset.bgRgb[0],
    bgG: preset.bgRgb[1],
    bgB: preset.bgRgb[2],
    accR: preset.accentRgb[0],
    accG: preset.accentRgb[1],
    accB: preset.accentRgb[2],
    portraitWidthScale: preset.portraitWidthScale,
    ctaTitle: preset.ctaTitle,
    ctaAction: preset.ctaAction,
    handleText: preset.buildHandleLine(handleText),
  };

  fs.writeFileSync(manifestPath, `\uFEFF${JSON.stringify(manifest, null, 2)}`, 'utf-8');

  const psScript = `param([string]$ManifestPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase

$jsonText = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8)
$m = $jsonText | ConvertFrom-Json

$w = [int]$m.width
$h = [int]$m.height
$coverUri = New-Object System.Uri([string]$m.coverPath)

$bmp = New-Object System.Windows.Media.Imaging.BitmapImage
$bmp.BeginInit()
$bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
$bmp.UriSource = $coverUri
$bmp.EndInit()
$bmp.Freeze()

$cropY = [int]([Math]::Round($bmp.PixelHeight * [double]$m.cropTopRatio))
$cropH = [int]([Math]::Round($bmp.PixelHeight * [double]$m.cropHeightRatio))
if ($cropY -lt 0) { $cropY = 0 }
if ($cropY + $cropH -gt $bmp.PixelHeight) { $cropH = $bmp.PixelHeight - $cropY }
$cropRect = New-Object System.Windows.Int32Rect(0, $cropY, $bmp.PixelWidth, $cropH)
$cropped = New-Object System.Windows.Media.Imaging.CroppedBitmap($bmp, $cropRect)

$dv = New-Object System.Windows.Media.DrawingVisual
$dc = $dv.RenderOpen()

$bgBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb([byte]$m.bgR, [byte]$m.bgG, [byte]$m.bgB))
$dc.DrawRectangle($bgBrush, $null, (New-Object System.Windows.Rect(0, 0, $w, $h)))

$bannerW = if ($w -gt $h) { [double]($w * 0.84) } else { [double]($w * [double]$m.portraitWidthScale) }
$bannerH = [double]($bannerW * ($cropH / $bmp.PixelWidth))
$bannerX = [double](($w - $bannerW) / 2.0)
$bannerY = if ($w -gt $h) { [double]($h * 0.08) } elseif ($w -eq $h) { [double]($h * 0.14) } else { [double]($h * 0.24) }

$dc.DrawImage($cropped, (New-Object System.Windows.Rect($bannerX, $bannerY, $bannerW, $bannerH)))

$goldColor = [System.Windows.Media.Color]::FromRgb([byte]$m.accR, [byte]$m.accG, [byte]$m.accB)
$goldBrush = New-Object System.Windows.Media.SolidColorBrush $goldColor
$lineW = [Math]::Min($w * 0.55, 520.0)
$lineX = ($w - $lineW) / 2.0
$lineY = $bannerY + $bannerH + ($(if ($w -gt $h) { 28.0 } else { 54.0 }))
$dc.DrawRectangle($goldBrush, $null, (New-Object System.Windows.Rect($lineX, $lineY, $lineW, 3.0)))

$bnCulture = [System.Globalization.CultureInfo]::GetCultureInfo("bn-IN")
$bnFace = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily("Nirmala UI")),
  [System.Windows.FontStyles]::Normal,
  [System.Windows.FontWeights]::SemiBold,
  [System.Windows.FontStretches]::Normal
)
$bnBoldFace = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily("Nirmala UI")),
  [System.Windows.FontStyles]::Normal,
  [System.Windows.FontWeights]::Bold,
  [System.Windows.FontStretches]::Normal
)
$handleFace = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily("Nirmala UI")),
  [System.Windows.FontStyles]::Normal,
  [System.Windows.FontWeights]::Normal,
  [System.Windows.FontStretches]::Normal
)

$titleSize = if ($w -gt $h) { 34.0 } else { 38.0 }
$actionSize = if ($w -gt $h) { 38.0 } else { 42.0 }
$handleSize = if ($w -gt $h) { 26.0 } else { 29.0 }

$ftTitle = New-Object System.Windows.Media.FormattedText([string]$m.ctaTitle, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $bnFace, $titleSize, [System.Windows.Media.Brushes]::White, 1.0)
$ftTitle.MaxTextWidth = [double]($w - 100)
$ftTitle.TextAlignment = [System.Windows.TextAlignment]::Center

$ftAction = New-Object System.Windows.Media.FormattedText([string]$m.ctaAction, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $bnBoldFace, $actionSize, $goldBrush, 1.0)
$ftAction.MaxTextWidth = [double]($w - 100)
$ftAction.TextAlignment = [System.Windows.TextAlignment]::Center

$handleBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(220, 226, 232, 240))
$ftHandle = New-Object System.Windows.Media.FormattedText([string]$m.handleText, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $handleFace, $handleSize, $handleBrush, 1.0)
$ftHandle.MaxTextWidth = [double]($w - 100)
$ftHandle.TextAlignment = [System.Windows.TextAlignment]::Center

$y1 = $lineY + ($(if ($w -gt $h) { 26.0 } else { 48.0 }))
$y2 = $y1 + $ftTitle.Height + 16.0
$y3 = $y2 + $ftAction.Height + 28.0

$dc.DrawText($ftTitle, (New-Object System.Windows.Point(50.0, $y1)))
$dc.DrawText($ftAction, (New-Object System.Windows.Point(50.0, $y2)))
$dc.DrawText($ftHandle, (New-Object System.Windows.Point(50.0, $y3)))
$dc.Close()

$rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
$rtb.Render($dv)
$enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
$stream = [System.IO.File]::Open([string]$m.outputPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
try {
  $enc.Save($stream)
} finally {
  $stream.Close()
}
`;

  fs.writeFileSync(scriptPath, `\uFEFF${psScript}`, 'utf-8');

  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ManifestPath', manifestPath],
      { timeout: 60000 },
      (err, _stdout, stderr) => {
        if (err) {
          logger.error('[CaptionOverlay] Outro card render error:', stderr || err.message);
          reject(new Error(`Outro card render failed: ${stderr || err.message}`));
        } else {
          resolve();
        }
      }
    );
  });

  return outputPath;
}

/**
 * Generates an auto-thumbnail PNG from the first scene image with a dark gradient
 * and crisp Bengali/English bold title text using WPF DirectWrite.
 */
export async function renderAutoThumbnailPng(params: {
  imagePath: string;
  title: string;
  outputPath: string;
  width: number;
  height: number;
}): Promise<string> {
  const { imagePath, title, outputPath, width, height } = params;
  const outDir = path.dirname(outputPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const manifestPath = path.join(outDir, 'thumb_manifest.json');
  const scriptPath = path.join(outDir, 'render_thumb.ps1');

  const cleanTitle = (title || 'নতুন গল্প').replace(/\s+/g, ' ').trim().slice(0, 72);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ imagePath, title: cleanTitle, outputPath, width, height }),
    'utf-8'
  );

  const psScript = `param([string]$ManifestPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase

$m = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$w = [int]$m.width
$h = [int]$m.height

$bmp = New-Object System.Windows.Media.Imaging.BitmapImage
$bmp.BeginInit()
$bmp.UriSource = New-Object System.Uri([string]$m.imagePath)
$bmp.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
$bmp.EndInit()
$bmp.Freeze()

$scale = [Math]::Max($w / $bmp.PixelWidth, $h / $bmp.PixelHeight)
$drawW = $bmp.PixelWidth * $scale
$drawH = $bmp.PixelHeight * $scale
$drawX = ($w - $drawW) / 2.0
$drawY = ($h - $drawH) / 2.0

$dv = New-Object System.Windows.Media.DrawingVisual
$dc = $dv.RenderOpen()
$dc.DrawImage($bmp, (New-Object System.Windows.Rect($drawX, $drawY, $drawW, $drawH)))

# Bottom-to-top dark gradient for high text contrast
$grad = New-Object System.Windows.Media.LinearGradientBrush
$grad.StartPoint = New-Object System.Windows.Point(0, 0.25)
$grad.EndPoint = New-Object System.Windows.Point(0, 1.0)
$grad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(20, 0, 0, 0), 0.0)))
$grad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(165, 0, 0, 0), 0.55)))
$grad.GradientStops.Add((New-Object System.Windows.Media.GradientStop([System.Windows.Media.Color]::FromArgb(235, 8, 10, 16), 1.0)))
$dc.DrawRectangle($grad, $null, (New-Object System.Windows.Rect(0, 0, $w, $h)))

$bnCulture = [System.Globalization.CultureInfo]::GetCultureInfo("bn-IN")
$boldFace = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily("Nirmala UI")),
  [System.Windows.FontStyles]::Normal,
  [System.Windows.FontWeights]::Bold,
  [System.Windows.FontStretches]::Normal
)

$fontSize = if ($w -gt $h) { 64.0 } else { 58.0 }
$padX = if ($w -gt $h) { 72.0 } else { 56.0 }
$maxW = [double]($w - $padX * 2)

$goldBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(250, 204, 21))
$shadowBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(230, 0, 0, 0))

$ftShadow = New-Object System.Windows.Media.FormattedText([string]$m.title, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $boldFace, $fontSize, $shadowBrush, 1.0)
$ftShadow.MaxTextWidth = $maxW
$ftShadow.TextAlignment = [System.Windows.TextAlignment]::Center

$ftText = New-Object System.Windows.Media.FormattedText([string]$m.title, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $boldFace, $fontSize, $goldBrush, 1.0)
$ftText.MaxTextWidth = $maxW
$ftText.TextAlignment = [System.Windows.TextAlignment]::Center

$textY = $h - $ftText.Height - ($(if ($w -gt $h) { 68.0 } else { 140.0 }))
$barW = [Math]::Min(220.0, $maxW * 0.45)
$barX = ($w - $barW) / 2.0
$barY = $textY - 24.0
$dc.DrawRoundedRectangle($goldBrush, $null, (New-Object System.Windows.Rect($barX, $barY, $barW, 7.0)), 3.5, 3.5)

$sx = $padX + 4.0
$sy = $textY + 4.0
$dc.DrawText($ftShadow, (New-Object System.Windows.Point($sx, $sy)))
$dc.DrawText($ftText, (New-Object System.Windows.Point($padX, $textY)))
$dc.Close()

$rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
$rtb.Render($dv)
$enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
$stream = [System.IO.File]::Open([string]$m.outputPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
try {
  $enc.Save($stream)
} finally {
  $stream.Close()
}
`;

  fs.writeFileSync(scriptPath, `\uFEFF${psScript}`, 'utf-8');

  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ManifestPath', manifestPath],
      { timeout: 60000 },
      (err, _stdout, stderr) => {
        if (err) {
          logger.error('[CaptionOverlay] Auto thumbnail render error:', stderr || err.message);
          reject(new Error(`Auto thumbnail render failed: ${stderr || err.message}`));
        } else {
          resolve();
        }
      }
    );
  });

  return outputPath;
}

export interface DocumentaryCalloutSpec {
  id: string;
  text: string;
  accent: 'amber' | 'red';
  startTime: number;
  endTime: number;
  pngPath?: string;
}

/**
 * Extracts a concise Documentary Callout badge (dates, stats, or chapter title)
 * from a scene's caption text.
 */
export function extractDocumentaryCallout(
  rawText: string
): { text: string; accent: 'amber' | 'red' } | null {
  const clean = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const headingMatch = clean.match(/^##\s*(.+)$/);
  if (headingMatch) {
    return { text: headingMatch[1].trim().slice(0, 42), accent: 'amber' };
  }

  // Urgent / tragedy / warning stats -> red badge
  const tragedyMatch = clean.match(
    /((?:কমপক্ষে\s*)?[০-৯0-9]+\s*(?:জন\s*(?:শ্রমিক\s*)?(?:মৃত|মারা\s*যান|গ্রেপ্তার|অভিযুক্ত)|শতাংশ)|[০-৯0-9]+\s*থেকে\s*[০-৯0-9]+\s*শতাংশ|১\.২৫|5\s*to\s*15%)/i
  );
  if (tragedyMatch) {
    return { text: tragedyMatch[1].trim(), accent: 'red' };
  }

  // Dates / years -> amber badge
  const dateMatch = clean.match(
    /([০-৯0-9]{1,2}\s*(?:জানুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর|January|February|March|April|May|June|July|August|September|October|November|December)[,\s]*[০-৯0-9]{0,4}|(?:19|20)[0-9]{2}|[১৯২০][০-৯]{3})/i
  );
  if (dateMatch) {
    return { text: dateMatch[1].replace(/,\s*$/, '').trim(), accent: 'amber' };
  }

  return null;
}

/**
 * Renders top-left Documentary Callout Badge PNGs (dates, stats, chapter tags)
 * with crisp DirectWrite Bengali text in a single PowerShell batch.
 */
export async function renderDocumentaryCalloutOverlays(params: {
  scenes: { captionText: string; startTime: number; endTime: number }[];
  width: number;
  height: number;
  outputDir: string;
}): Promise<DocumentaryCalloutSpec[]> {
  const { scenes, width, height, outputDir } = params;
  if (process.platform !== 'win32') return [];

  const callouts: DocumentaryCalloutSpec[] = [];
  for (let i = 0; i < scenes.length; i++) {
    const extracted = extractDocumentaryCallout(scenes[i].captionText);
    if (!extracted) continue;
    const dur = scenes[i].endTime - scenes[i].startTime;
    if (dur < 1.0) continue;
    callouts.push({
      id: `doc_${i + 1}`,
      text: extracted.text,
      accent: extracted.accent,
      startTime: scenes[i].startTime,
      endTime: scenes[i].endTime,
    });
  }

  if (callouts.length === 0) return [];

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const manifestPath = path.join(outputDir, 'doc_manifest.json');
  const scriptPath = path.join(outputDir, 'render_doc_overlays.ps1');

  const manifest = {
    width,
    height,
    items: callouts.map((c) => ({
      id: c.id,
      text: c.text,
      accent: c.accent,
      pngPath: path.join(outputDir, `${c.id}.png`),
    })),
  };

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

  const psScript = `param([string]$ManifestPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase

$m = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$w = [int]$m.width
$h = [int]$m.height

$bnCulture = [System.Globalization.CultureInfo]::GetCultureInfo("bn-IN")
$boldFace = New-Object System.Windows.Media.Typeface(
  (New-Object System.Windows.Media.FontFamily("Nirmala UI")),
  [System.Windows.FontStyles]::Normal,
  [System.Windows.FontWeights]::Bold,
  [System.Windows.FontStretches]::Normal
)

$fontSize = if ($w -gt $h) { 32.0 } else { 30.0 }
$padX = 24.0
$padY = 12.0
$marginLeft = if ($w -gt $h) { 56.0 } else { 36.0 }
$marginTop = if ($w -gt $h) { 52.0 } else { 110.0 }

$bgBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(220, 15, 23, 42))
$amberBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(245, 158, 11))
$redBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(239, 68, 68))

foreach ($item in $m.items) {
  $dv = New-Object System.Windows.Media.DrawingVisual
  $dc = $dv.RenderOpen()

  $accentBrush = if ($item.accent -eq "red") { $redBrush } else { $amberBrush }
  $ft = New-Object System.Windows.Media.FormattedText([string]$item.text, $bnCulture, [System.Windows.FlowDirection]::LeftToRight, $boldFace, $fontSize, [System.Windows.Media.Brushes]::White, 1.0)
  $ft.MaxTextWidth = [double]($w * 0.72)

  $boxW = $ft.Width + $padX * 2 + 12.0
  $boxH = $ft.Height + $padY * 2

  $textX = $marginLeft + $padX + 6.0
  $textY = $marginTop + $padY
  $dc.DrawRoundedRectangle($bgBrush, $null, (New-Object System.Windows.Rect($marginLeft, $marginTop, $boxW, $boxH)), 10.0, 10.0)
  $dc.DrawRoundedRectangle($accentBrush, $null, (New-Object System.Windows.Rect($marginLeft, $marginTop, 8.0, $boxH)), 4.0, 4.0)
  $dc.DrawText($ft, (New-Object System.Windows.Point($textX, $textY)))
  $dc.Close()

  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($dv)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
  $stream = [System.IO.File]::Open([string]$item.pngPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  try {
    $enc.Save($stream)
  } finally {
    $stream.Close()
  }
}
`;

  fs.writeFileSync(scriptPath, `\uFEFF${psScript}`, 'utf-8');

  await new Promise<void>((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ManifestPath', manifestPath],
      { timeout: 60000 },
      (err, _stdout, stderr) => {
        if (err) {
          logger.error('[CaptionOverlay] Documentary callout render error:', stderr || err.message);
          reject(new Error(`Documentary callout render failed: ${stderr || err.message}`));
        } else {
          resolve();
        }
      }
    );
  });

  return callouts.map((c, idx) => ({
    ...c,
    pngPath: manifest.items[idx].pngPath,
  }));
}
