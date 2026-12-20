import { QRCodeSVG } from 'qrcode.react';

export interface QrCodeBoxProps {
  value: string;
  size?: number;
  label: string;
  className?: string;
}

/**
 * Isolated QR code component so `qrcode.react` is only bundled into
 * lazy-loaded Poster and Board chunks (zero bytes on Join/Token routes).
 * Always renders pure black modules on pure white with a 4-module quiet zone
 * and error correction level Q — even in dark mode.
 */
export default function QrCodeBox({ value, size = 280, label, className = '' }: QrCodeBoxProps) {
  return (
    <div
      data-testid="qr-code-card"
      className={['inline-flex items-center justify-center rounded-[var(--radius-md)] border border-[#CBD5E1] bg-white p-3', className]
        .filter(Boolean)
        .join(' ')}
      style={{ backgroundColor: '#FFFFFF' }}
    >
      <QRCodeSVG
        value={value}
        size={size}
        level="Q"
        marginSize={4}
        bgColor="#FFFFFF"
        fgColor="#000000"
        title={label}
      />
    </div>
  );
}
