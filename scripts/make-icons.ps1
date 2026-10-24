Add-Type -AssemblyName System.Drawing
$iconDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\public\icons'))
[IO.Directory]::CreateDirectory($iconDirectory) | Out-Null
foreach ($icon in @(@(192,'icon-192.png'),@(512,'icon-512.png'),@(512,'maskable-512.png'),@(180,'apple-touch-icon.png'))) {
  $size = [int]$icon[0]
  $bitmap = New-Object System.Drawing.Bitmap($size,$size)
  $graphics = [Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#284b3d'))
  $scale = $size / 512.0
  $cream = New-Object Drawing.Pen([Drawing.ColorTranslator]::FromHtml('#fffaf0'), [single](35*$scale))
  $cream.StartCap = [Drawing.Drawing2D.LineCap]::Round
  $cream.EndCap = [Drawing.Drawing2D.LineCap]::Round
  $graphics.DrawArc($cream,[single](143*$scale),[single](144*$scale),[single](206*$scale),[single](223*$scale),[single]45,[single]270)
  $orange = New-Object Drawing.Pen([Drawing.ColorTranslator]::FromHtml('#df9568'), [single](10*$scale))
  foreach ($angle in @(0,45,90,135)) {
    $dx = [Math]::Cos($angle*[Math]::PI/180)*28
    $dy = [Math]::Sin($angle*[Math]::PI/180)*28
    $graphics.DrawLine($orange,[single]((352-$dx)*$scale),[single]((153-$dy)*$scale),[single]((352+$dx)*$scale),[single]((153+$dy)*$scale))
  }
  $bitmap.Save((Join-Path $iconDirectory $icon[1]),[Drawing.Imaging.ImageFormat]::Png)
  $cream.Dispose()
  $orange.Dispose()
  $graphics.Dispose()
  $bitmap.Dispose()
}
Write-Output 'Bundled Cookd icons generated.'
