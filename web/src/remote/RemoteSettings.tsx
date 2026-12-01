import { useCallback, useEffect, useState } from "react";
import { Copy, Smartphone } from "lucide-react";
import { formatAge, useNow } from "../app/shell";
import { toast } from "../ui/overlays";
import { QrCode } from "./QrCode";
import {
  getRemote,
  setRemote,
  unpairDevice,
  type RemoteInfoPlus,
} from "./remoteApi";
import "./remote.css";
import { PRODUCT_NAME } from "../lib/product";

const POLL_MS = 4000;

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** "ab12cd…" → lines of eight "AB:12:CD:…" pairs, easier to compare by eye. */
const fingerprintLines = (hex: string) =>
  (hex.toUpperCase().match(/.{1,16}/g) ?? []).map((l) =>
    l.match(/.{2}/g)!.join(":"),
  );

async function copy(text: string, what = "Adresse"): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} kopiert`);
  } catch {
    toast("Kopieren hat nicht geklappt. Markiere die Adresse von Hand.");
  }
}

/** Settings section "Fernzugriff": switch, QR code, addresses, pairing code, paired devices. */
export function RemoteSettings() {
  const [info, setInfo] = useState<RemoteInfoPlus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<"browser" | "app">("browser");
  const now = useNow(1000);

  const refresh = useCallback(async () => {
    try {
      setInfo(await getRemote());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  // The code just ran out: ask for the next one at once instead of waiting for the poll.
  const expired = !!info?.codeExpiresAt && info.codeExpiresAt <= now;
  useEffect(() => {
    if (expired) void refresh();
  }, [expired, refresh]);

  const toggle = async () => {
    if (!info || busy) return;
    setBusy(true);
    try {
      setInfo(await setRemote(!info.enabled));
      setError(null);
    } catch (err) {
      toast(`Fernzugriff: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const unpair = async (id: string, name: string) => {
    try {
      setInfo(await unpairDevice(id));
      toast(`${name} ist entkoppelt`);
    } catch (err) {
      toast(`Entkoppeln fehlgeschlagen: ${(err as Error).message}`);
    }
  };

  // Only the computer itself gets the device list; on a phone this section is information only.
  const onPhone = !!info && info.devices === undefined;
  const on = info?.enabled === true;
  const first = info?.urls[0];
  const tailscale = new Set(
    info?.addresses?.filter((a) => a.tailscale).map((a) => a.ip),
  );
  const viaTailscale = (url: string) => tailscale.has(new URL(url).hostname);
  const left = info?.codeExpiresAt ? info.codeExpiresAt - now : 0;

  const codeBox = info && (
    <div className="remote-code" aria-live="polite">
      <span className="section-title">Kopplungs-Code</span>
      <strong
        className="remote-code-digits"
        aria-label={info.code ? info.code.split("").join(" ") : "wird erzeugt"}
      >
        {info.code ? `${info.code.slice(0, 3)} ${info.code.slice(3)}` : "… …"}
      </strong>
      <span className="hint">
        {info.code
          ? `gilt noch ${clock(left)} oder bis ein Gerät gekoppelt ist`
          : "wird erzeugt"}
      </span>
    </div>
  );

  return (
    <>
      <header className="settings-head">
        <h3>Fernzugriff</h3>
        <p>
          Sieh vom Sofa aus, was deine Agenten tun, beantworte Rückfragen und
          schick die nächste Aufgabe. Dein Handy spricht dabei direkt mit diesem
          Rechner, nichts läuft über einen fremden Server.
        </p>
      </header>

      {onPhone ? (
        <p className="hint">
          Dieses Gerät ist mit dem Rechner gekoppelt. Fernzugriff und gekoppelte
          Geräte verwaltest du in {PRODUCT_NAME} am Rechner selbst.
        </p>
      ) : (
        <div className="switch-row">
          <div>
            <strong id="remote-label">Fernzugriff einschalten</strong>
            <p>
              Nur im eigenen Netz oder über Tailscale. Der Browser verbindet
              sich unverschlüsselt (http), die Android-App verschlüsselt. Das
              Terminal bleibt am Rechner.
            </p>
          </div>
          <button
            className="switch"
            role="switch"
            aria-checked={on}
            aria-labelledby="remote-label"
            disabled={!info || busy}
            onClick={() => void toggle()}
          />
        </div>
      )}
      {error && !info && (
        <p className="hint warn">Der Server antwortet nicht: {error}</p>
      )}

      {on && !onPhone && (
        <>
          {info.urls.length === 0 ? (
            <p className="hint warn">
              Keine Netzwerkadresse gefunden. Verbinde den Rechner mit WLAN oder
              Kabel; {PRODUCT_NAME} sucht von selbst weiter.
            </p>
          ) : (
            <>
              <div
                className="segmented remote-target"
                role="group"
                aria-label="Koppeln mit"
              >
                <button
                  aria-pressed={target === "browser"}
                  onClick={() => setTarget("browser")}
                >
                  Browser
                </button>
                <button
                  aria-pressed={target === "app"}
                  onClick={() => setTarget("app")}
                >
                  Android-App
                </button>
              </div>
              {target === "app" ? (
                info.appPairUrl && info.https ? (
                  <section
                    className="remote-pair"
                    aria-label="Android-App koppeln"
                  >
                    <div className="remote-qr">
                      <QrCode
                        text={info.appPairUrl}
                        label="QR-Code zum Koppeln der Android-App"
                      />
                    </div>
                    <div className="remote-how">
                      <ol className="remote-steps">
                        <li>In der {PRODUCT_NAME}-App „Koppeln“ wählen.</li>
                        <li>
                          QR-Code scannen. Code und Adressen stecken darin.
                        </li>
                        <li>
                          Die App vertraut nur diesem Rechner: Sie prüft den
                          Fingerabdruck unten.
                        </li>
                      </ol>
                      <div className="remote-urls">
                        {info.https.urls.map((u) => (
                          <button
                            key={u}
                            className="remote-url"
                            onClick={() => void copy(u)}
                            title="Adresse kopieren"
                          >
                            <span className="mono">{u}</span>
                            {viaTailscale(u) && (
                              <span className="chip">Tailscale</span>
                            )}
                            <Copy size={14} aria-hidden />
                          </button>
                        ))}
                      </div>
                      <button
                        className="remote-fp"
                        onClick={() =>
                          void copy(info.appPairUrl!, "Kopplungsadresse")
                        }
                        title="Kopplungsadresse kopieren (zum Eintippen in der App)"
                      >
                        <span className="section-title">
                          Fingerabdruck (SHA-256)
                        </span>
                        <span className="mono">
                          {fingerprintLines(info.https.fingerprint).map((l) => (
                            <span key={l}>{l}</span>
                          ))}
                        </span>
                      </button>
                      {codeBox}
                    </div>
                  </section>
                ) : (
                  <p className="hint warn">
                    Der verschlüsselte Zugang für die App ist noch nicht bereit.
                    Die Gründe stehen unten.
                  </p>
                )
              ) : (
                <section className="remote-pair" aria-label="Handy koppeln">
                  <div className="remote-qr">
                    <QrCode text={first!} label={`QR-Code für ${first}`} />
                  </div>
                  <div className="remote-how">
                    <ol className="remote-steps">
                      <li>Handy und Rechner im selben WLAN.</li>
                      <li>
                        QR-Code mit der Kamera scannen oder die Adresse
                        eintippen.
                      </li>
                      <li>Den Code unten auf dem Handy eingeben.</li>
                    </ol>
                    <div className="remote-urls">
                      {info.urls.map((u) => (
                        <button
                          key={u}
                          className="remote-url"
                          onClick={() => void copy(u)}
                          title="Adresse kopieren"
                        >
                          <span className="mono">{u}</span>
                          {viaTailscale(u) && (
                            <span className="chip">Tailscale</span>
                          )}
                          <Copy size={14} aria-hidden />
                        </button>
                      ))}
                    </div>
                    {codeBox}
                  </div>
                </section>
              )}
            </>
          )}
          {info.problems?.map((p) => (
            <p key={p} className="hint warn">
              {p}
            </p>
          ))}
        </>
      )}

      {info?.devices && info.devices.length > 0 && (
        <section className="field">
          <label id="remote-devices">Gekoppelte Geräte</label>
          <ul className="provider-list" aria-labelledby="remote-devices">
            {info.devices.map((d) => (
              <li key={d.id} className="provider">
                <Smartphone
                  size={16}
                  className="remote-device-icon"
                  aria-hidden
                />
                <span className="provider-main">
                  <strong>{d.name}</strong>
                  <span>
                    {now - d.lastSeen < 90_000
                      ? "gerade verbunden"
                      : `zuletzt vor ${formatAge(d.lastSeen, now)}`}
                  </span>
                </span>
                <button
                  className="btn sm ghost"
                  onClick={() => void unpair(d.id, d.name)}
                >
                  Entkoppeln
                </button>
              </li>
            ))}
          </ul>
          <span className="hint">
            Bis zu 8 Geräte. Ein Gerät, das 30 Tage nicht benutzt wurde, muss
            neu gekoppelt werden.
          </span>
        </section>
      )}

      <p className="hint warn">
        Im Browser ist die Verbindung nicht verschlüsselt: Wer im selben Netz
        mitliest, sieht alles, auch das Kopplungs-Cookie. Die Android-App
        verbindet sich verschlüsselt und nur mit diesem Rechner. Nutze
        Fernzugriff nur in Netzen, denen du traust. Für fremde Netze und von
        unterwegs brauchst du ein VPN wie Tailscale und öffnest dann dessen
        Adresse des Rechners.
      </p>
      <p className="hint">
        Ein gekoppeltes Gerät kann alles auslösen, was deine Chats ohnehin
        dürfen: ein Chat mit „Alles erlaubt“ führt auch vom Handy aus Befehle
        aus. Die Rechte eines Chats lassen sich vom Handy aus nur verringern.
        Terminal, Ordner, Projekte, Zeitpläne, Skills und Einstellungen wie
        Rechte-Vorgabe und Editor bleiben dem Rechner vorbehalten.
      </p>
    </>
  );
}
