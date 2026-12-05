export interface InitFile {
  path: string;
  content: string;
}

const debugOverrides = `    <debug-overrides>
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </debug-overrides>
`;

export function debugTrustFiles(module: string, manifest: string, readMainXml: (name: string) => string): InitFile[] {
  const name = /android:networkSecurityConfig="@xml\/(\w+)"/.exec(manifest)?.[1];
  if (!name) {
    return [
      {
        path: `${module}/src/debug/res/xml/network_security_config.xml`,
        content: `<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n${debugOverrides}</network-security-config>\n`,
      },
      {
        path: `${module}/src/debug/AndroidManifest.xml`,
        content: `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:networkSecurityConfig="@xml/network_security_config" />\n</manifest>\n`,
      },
    ];
  }
  const main = readMainXml(name);
  if (main.includes("<debug-overrides")) return [];
  if (!main.includes("</network-security-config>")) throw new Error(`${module}/src/main/res/xml/${name}.xml: expected a </network-security-config> end tag`);
  return [{ path: `${module}/src/debug/res/xml/${name}.xml`, content: main.replace("</network-security-config>", `${debugOverrides}</network-security-config>`) }];
}
