import { useEffect, useRef, useState } from "react";
interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
export function usePwa() {
  const [ready, setReady] = useState(false),
    [waiting, setWaiting] = useState(false),
    [message, setMessage] = useState(
      "Préparation de l’utilisation hors ligne…",
    ),
    [online, setOnline] = useState(navigator.onLine),
    [installable, setInstallable] = useState(false);
  const registration = useRef<ServiceWorkerRegistration | null>(null),
    installEvent = useRef<InstallEvent | null>(null),
    applying = useRef(false);
  useEffect(() => {
    const net = () => setOnline(navigator.onLine),
      prompt = (e: Event) => {
        e.preventDefault();
        installEvent.current = e as InstallEvent;
        setInstallable(true);
      },
      installed = () => {
        setInstallable(false);
        setMessage("Cookd est installé.");
      };
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    window.addEventListener("beforeinstallprompt", prompt);
    window.addEventListener("appinstalled", installed);
    async function checkReady(reg: ServiceWorkerRegistration) {
      setWaiting(!!reg.waiting);
      if (!reg.active) return;
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => {
        setReady(e.data?.ready === true);
        setMessage(
          e.data?.ready
            ? "Prêt à utiliser hors ligne"
            : "Les fichiers hors ligne ne sont pas prêts. Reconnectez-vous et rechargez.",
        );
        channel.port1.close();
      };
      reg.active.postMessage({ type: "CHECK_CACHE" }, [channel.port2]);
    }
    const changed = () => {
      if (applying.current) location.reload();
      else if (registration.current) {
        setWaiting(!!registration.current.waiting);
        void checkReady(registration.current);
      }
    };
    navigator.serviceWorker?.addEventListener("controllerchange", changed);
    if (!import.meta.env.PROD)
      setMessage(
        "La préparation hors ligne est disponible dans l’aperçu de production.",
      );
    else if (!("serviceWorker" in navigator))
      setMessage(
        "La préparation hors ligne n’est pas disponible dans ce navigateur.",
      );
    else
      navigator.serviceWorker
        .register(`${import.meta.env.BASE_URL}sw.js`)
        .then((reg) => {
          registration.current = reg;
          setWaiting(!!reg.waiting);
          const observe = () => {
            const installing = reg.installing;
            installing?.addEventListener("statechange", () => {
              if (installing.state === "installed") {
                setWaiting(!!reg.waiting);
                if (!navigator.serviceWorker.controller)
                  void navigator.serviceWorker.ready.then(checkReady);
              }
              if (installing.state === "redundant")
                setMessage(
                  "La préparation hors ligne a échoué. Reconnectez-vous et réessayez.",
                );
            });
          };
          reg.addEventListener("updatefound", observe);
          observe();
          void navigator.serviceWorker.ready.then(checkReady);
        })
        .catch(() =>
          setMessage(
            "La préparation hors ligne a échoué. Utilisez une adresse HTTPS ou localhost, puis rechargez.",
          ),
        );
    return () => {
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      window.removeEventListener("beforeinstallprompt", prompt);
      window.removeEventListener("appinstalled", installed);
      navigator.serviceWorker?.removeEventListener("controllerchange", changed);
    };
  }, []);
  return {
    ready,
    waiting,
    message,
    online,
    installable,
    install: async () => {
      if (installEvent.current) {
        await installEvent.current.prompt();
        await installEvent.current.userChoice;
        installEvent.current = null;
        setInstallable(false);
      }
    },
    check: async () => {
      try {
        await registration.current?.update();
        setMessage(
          "Vérification des mises à jour terminée. Vos données restent sur cet appareil.",
        );
      } catch {
        setMessage(
          "Impossible de vérifier les mises à jour. Reconnectez-vous et réessayez.",
        );
      }
    },
    apply: async (flush: () => Promise<void>) => {
      try {
        await flush();
        if (registration.current?.waiting) {
          applying.current = true;
          registration.current.waiting.postMessage({ type: "ACTIVATE_UPDATE" });
        }
      } catch {
        setMessage(
          "Mise à jour suspendue : vos dernières modifications n’ont pas pu être enregistrées. Exportez une sauvegarde avant de recharger.",
        );
      }
    },
  };
}
export function installationHelp() {
  const ua = navigator.userAgent;
  if (
    /iPad|iPhone|iPod/.test(ua) ||
    (/Mac/.test(ua) && navigator.maxTouchPoints > 1)
  )
    return "Sur iPhone ou iPad, ouvrez le lien HTTPS dans Safari. Touchez Partager → Sur l’écran d’accueil, puis activez l’ouverture comme app Web si cette option est proposée. Attendez « Prêt à utiliser hors ligne », puis ouvrez Cookd une fois à partir de son icône avant d’essayer le mode avion.";
  if (/Android/.test(ua))
    return "Sur Android, ouvrez le lien HTTPS dans Chrome ou un autre navigateur compatible. Choisissez Installer l’application, ou ouvrez le menu du navigateur → Installer l’application / Ajouter à l’écran d’accueil. Attendez « Prêt à utiliser hors ligne » : un raccourci seul ne garantit pas l’accès hors ligne.";
  return "Sur ordinateur, dans Chrome ou Edge, utilisez Installer l’application ou l’icône d’installation dans la barre d’adresse. Dans Safari sur macOS, choisissez Fichier → Ajouter au Dock. Firefox permet d’utiliser le site hors ligne, mais peut ne pas proposer l’installation. Attendez « Prêt à utiliser hors ligne » avant de vous déconnecter.";
}
