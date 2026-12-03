import { Router } from 'express';

const androidAppId = 'sx.root.threetledger';
const iosBundleId = 'com.example.mobile';
const androidFingerprint = process.env.MOBILE_ANDROID_CERT_SHA256?.trim();
const appleTeamId = process.env.MOBILE_IOS_TEAM_ID?.trim();
const mobileRoute =
  /^\/open(\/(?:(?:accounts|transactions|income|expenses|transfers|categories|statistics|budget-planning|profile(?:\/[a-z-]+)?|about)\/?)?)$/;

export const mobileLinks = Router();

mobileLinks.get('/.well-known/assetlinks.json', (_req, res) => {
  if (!androidFingerprint || !/^(?:[0-9a-f]{2}:){31}[0-9a-f]{2}$/i.test(androidFingerprint)) {
    res.sendStatus(404);
    return;
  }
  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: androidAppId,
        sha256_cert_fingerprints: [androidFingerprint.toUpperCase()],
      },
    },
  ]);
});

mobileLinks.get('/.well-known/apple-app-site-association', (_req, res) => {
  if (!appleTeamId || !/^[A-Z0-9]{10}$/.test(appleTeamId)) {
    res.sendStatus(404);
    return;
  }
  res.json({ applinks: { details: [{ appIDs: [`${appleTeamId}.${iosBundleId}`], components: [{ '/': '/open/*' }] }] } });
});

mobileLinks.get(mobileRoute, (req, res) => {
  const path = req.params[0];
  const query = new URL(req.originalUrl, 'https://localhost').search;
  res.redirect(302, path + query);
});
