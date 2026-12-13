import { useState } from "react";
import { adresseHlValide } from "../data/futuresHl";
import { Bouton, Input } from "./ui";

export function FiltreAdresse({ appliquer, local }: { local?: boolean; appliquer: (adresse: string) => void }) {
  const [saisie, saisir] = useState("");
  const [invalide, signaler] = useState(false);
  return (
    <form className="fut-adresse" onSubmit={e => {
      e.preventDefault();
      const adresse = saisie.trim();
      if (!adresseHlValide(adresse)) return signaler(true);
      appliquer(adresse.toLowerCase());
    }}>
      <Input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
        aria-label="Adresse publique" placeholder="Adresse publique 0x…" aria-invalid={invalide}
        value={saisie} onChange={e => { saisir(e.target.value); signaler(false); }} />
      <Bouton type="submit">Appliquer</Bouton>
      {invalide && <p role="alert" className="text-down">Adresse attendue au format 0x suivi de 40 caractères hexadécimaux.</p>}
      <p>{local ? "Filtre appliqué aux archives locales." : "Seule l’adresse publique est envoyée à Hyperliquid."} Ne saisissez jamais de clé privée.</p>
    </form>
  );
}
