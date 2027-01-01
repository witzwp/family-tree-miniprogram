'use strict';

const POSTER_WIDTH = 600;
const POSTER_HEIGHT = 920;
const QR_SIZE = 240;
const QR_QUIET_ZONE = 24;

/** Trims text to a measured width, retaining an ellipsis when needed. */
function fitText(ctx, text, maxWidth) {
  const value = String(text || '').trim();
  if (!value) return '';
  if (ctx.measureText(value).width <= maxWidth) return value;
  let result = value;
  while (result && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return result ? `${result}…` : '…';
}

/** Wraps Chinese/Latin copy to measured lines without overflowing the poster. */
function wrapText(ctx, text, maxWidth, maxLines) {
  const chars = Array.from(String(text || ''));
  const lines = [];
  let line = '';
  for (const char of chars) {
    const candidate = line + char;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = char;
      if (lines.length === maxLines) break;
    } else {
      line = candidate;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && chars.join('').length > lines.join('').length) {
    lines[maxLines - 1] = fitText(ctx, lines[maxLines - 1], maxWidth - ctx.measureText('…').width) + '…';
  }
  return lines;
}

/** Returns the non-stretched QR square, including four sides of quiet zone. */
function qrLayout() {
  return {
    x: (POSTER_WIDTH - QR_SIZE) / 2,
    y: 430,
    size: QR_SIZE,
    quietZone: QR_QUIET_ZONE,
    imageX: (POSTER_WIDTH - QR_SIZE) / 2 + QR_QUIET_ZONE,
    imageY: 430 + QR_QUIET_ZONE,
    imageSize: QR_SIZE - QR_QUIET_ZONE * 2,
  };
}

/** Draws only redacted invitation data; no roster, birthday, contact, or stats. */
function drawPoster(ctx, data, qrImage) {
  ctx.fillStyle = '#f7f0e6';
  ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  ctx.fillStyle = '#8b4513';
  ctx.fillRect(0, 0, POSTER_WIDTH, 260);
  ctx.fillStyle = '#d2691e';
  ctx.beginPath();
  ctx.arc(510, 70, 120, 0, Math.PI * 2);
  ctx.fill();

  // Neutral family emblem: the default when no optional avatar is provided.
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(POSTER_WIDTH / 2, 118, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8b4513';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('家', POSTER_WIDTH / 2, 121);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText(fitText(ctx, data.familyName || '我的家族', 500), POSTER_WIDTH / 2, 205);

  ctx.fillStyle = '#ffffff';
  roundRect(ctx, 36, 288, POSTER_WIDTH - 72, 580, 24);
  ctx.fill();
  ctx.fillStyle = '#8b4513';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText('一封家族邀请', POSTER_WIDTH / 2, 336);

  ctx.fillStyle = '#4a3728';
  ctx.font = '27px sans-serif';
  const copy = wrapText(ctx, data.invitationText || '家是最温暖的归处，邀请您加入我们的家族', 450, 2);
  copy.forEach((line, index) => ctx.fillText(line, POSTER_WIDTH / 2, 382 + index * 40));

  const qr = qrLayout();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(qr.x, qr.y, qr.size, qr.size);
  ctx.strokeStyle = '#eee2d2';
  ctx.lineWidth = 2;
  ctx.strokeRect(qr.x, qr.y, qr.size, qr.size);
  ctx.drawImage(qrImage, qr.imageX, qr.imageY, qr.imageSize, qr.imageSize);

  ctx.fillStyle = '#4a3728';
  ctx.font = '24px sans-serif';
  const instructions = wrapText(ctx, data.entryInstructions || '使用微信长按识别小程序码，查看邀请后确认加入', 450, 2);
  instructions.forEach((line, index) => ctx.fillText(line, POSTER_WIDTH / 2, 712 + index * 36));
  ctx.fillStyle = '#777777';
  ctx.font = '21px sans-serif';
  ctx.fillText('扫码仅查看邀请，确认后才会加入家族', POSTER_WIDTH / 2, 798);
  ctx.fillText(`邀请有效期至 ${formatDate(data.expiresAt)}`, POSTER_WIDTH / 2, 832);
  return { width: POSTER_WIDTH, height: POSTER_HEIGHT, qr };
}

function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.arcTo(x + width, y, x + width, y + radius, radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
  ctx.lineTo(x + radius, y + height);
  ctx.arcTo(x, y + height, x, y + height - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function formatDate(timestamp) {
  if (!timestamp) return '以邀请页面为准';
  const date = new Date(timestamp * 1000);
  if (!Number.isFinite(date.getTime())) return '以邀请页面为准';
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

module.exports = { POSTER_WIDTH, POSTER_HEIGHT, qrLayout, fitText, wrapText, drawPoster, formatDate };
