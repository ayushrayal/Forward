import QRCode from 'qrcode';

const line = '─'.repeat(56);

/** Prints the pairing QR code and code in the terminal. Never prints device tokens. */
export async function printPairingBanner({ displayCode, pairingUrl, otherUrls = [], expiresAt, uiUrl }) {
  let qr;
  try {
    qr = await QRCode.toString(pairingUrl, { type: 'terminal', small: true, errorCorrectionLevel: 'M' });
  } catch {
    qr = '(could not render QR code in this terminal)';
  }
  const minutes = Math.max(1, Math.round((Date.parse(expiresAt) - Date.now()) / 60_000));
  console.log(`\n${line}`);
  console.log('  FORWARD — pair a phone with this PC');
  console.log(line);
  console.log(qr);
  console.log(`  1. On the Android phone, scan this QR code with the camera,`);
  console.log(`     or open the dashboard and enter the code below.`);
  console.log(`\n     Pairing code:  ${displayCode}     (expires in ~${minutes} min, single use)`);
  console.log(`     Opens:         ${pairingUrl}`);
  if (otherUrls.length) console.log(`     Other networks: ${otherUrls.join('  ')}`);
  console.log(`\n  2. Confirm here (or in ${uiUrl}) when the phone asks.`);
  console.log(`${line}\n`);
}

export function printStatus(message) {
  console.log(`  » ${message}`);
}
