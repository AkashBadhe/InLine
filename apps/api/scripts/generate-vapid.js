// Prints a VAPID key pair to paste into .env (web-push resolves from apps/api).
const webpush = require('web-push');

const keys = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
