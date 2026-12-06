// Loaded by the unpackaged development application only. All credentials in this fixture are synthetic.
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('node:crypto');
const key = createHash('sha256').update('Fixed integration-test key for synthetic values').digest();
module.exports = {
  isEncryptionAvailable: () => true,
  encryptString(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
  },
  decryptString(value) {
    const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0,12));
    decipher.setAuthTag(value.subarray(12,28));
    return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString('utf8');
  }
};
