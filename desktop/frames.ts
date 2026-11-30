// Rules for requests and frame navigations of the window, kept free of Electron so they can be checked anywhere.

const parse = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/**
 * The window's host name on a port that is not the app's. Browsers bind cookies to the host name, not the port, so
 * a request there would carry the window cookie to whatever listens on that port.
 */
export function otherPortOfWindowHost(url: string, host: string, port: number): boolean {
  const u = parse(url);
  return !!u && u.hostname.toLowerCase().replace(/\.$/, '') === host && u.port !== String(port);
}

/**
 * A frame that shows a vault file of the app (a card) may only be replaced by another vault file of the app; a link to
 * anywhere else opens outside the window, so no foreign document takes over the card's frame and its bridge.
 */
export function leavesVaultFile(frameUrl: string, target: string, appOrigin: string): boolean {
  const vaultFile = (s: string) => {
    const u = parse(s);
    return !!u && u.origin === appOrigin && u.pathname.startsWith('/vault-raw/');
  };
  return vaultFile(frameUrl) && !vaultFile(target);
}
