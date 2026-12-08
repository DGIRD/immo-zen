// Application Android (Trusted Web Activity, android/twa-manifest.json) : Chrome n'affiche l'application en plein écran,
// sans barre d'adresse, que si le domaine déclare les certificats de signature de l'application.
/** Contenu de /.well-known/assetlinks.json, ou null sans empreinte. */
export function assetLinks(fingerprints, packageName = 'fr.immozen.app') {
  const list = String(fingerprints || '').split(/[\s,;]+/).map((f) => f.trim().toUpperCase()).filter(Boolean);
  for (const f of list) {
    if (!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f)) throw new Error(`IMMOZEN_ANDROID_SHA256 : empreinte SHA-256 invalide « ${f} » (attendu : 32 octets AA:BB:…).`);
  }
  if (!list.length) return null;
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: list },
  }];
}

