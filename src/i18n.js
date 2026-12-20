// -----------------------------------------------------------------------------
// The user-facing texts: the connection status and the action answers, in
// English and French.
// -----------------------------------------------------------------------------

import { irishTime } from './model.js';

/**
 * The attribution waterlevel.ie asks for (CC BY 4.0), with the reference to
 * its disclaimer: shown wherever the data is shown (status, test button).
 */
export const ATTRIBUTION = {
  en: 'Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.) Provisional, unchecked data: see the disclaimer of waterlevel.ie (https://waterlevel.ie/disclaimer/).',
  fr: 'Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.) Données provisoires, non vérifiées : voir l’avertissement de waterlevel.ie (https://waterlevel.ie/disclaimer/).',
};

/** Why a download failed, by SourceError kind. */
export function reason(kind) {
  switch (kind) {
    case 'limited':
      return { en: 'too many requests', fr: 'trop de requêtes' };
    case 'server':
      return { en: 'service unavailable', fr: 'service indisponible' };
    case 'refused':
      return { en: 'access refused by waterlevel.ie', fr: 'accès refusé par waterlevel.ie' };
    case 'answer':
      return { en: 'unreadable answer', fr: 'réponse illisible' };
    case 'http':
      return { en: 'unexpected answer', fr: 'réponse inattendue' };
    default:
      return { en: 'network error', fr: 'erreur réseau' };
  }
}

export const T = {
  noStation: {
    en: 'No station chosen: enter station numbers (or names) in the configuration. The "Search stations" button finds them.',
    fr: 'Aucune station choisie : saisissez des numéros (ou des noms) de stations dans la configuration. Le bouton « Chercher des stations » les trouve.',
  },
  ok: ({ stations, interval, fresh }) => ({
    en: `${stations} station(s), ${fresh} with a current value, read every ${interval} min from waterlevel.ie.`,
    fr: `${stations} station(s), dont ${fresh} avec une valeur actuelle, lues toutes les ${interval} min sur waterlevel.ie.`,
  }),
  notReadYet: (at) => ({
    en: `Not read yet: first download at ${irishTime(at)}.`,
    fr: `Pas encore lu : premier téléchargement à ${irishTime(at)}.`,
  }),
  failed: (r, at) => ({
    en: `Last download failed (${r.en}); the last values are kept while current. Next try at ${irishTime(at)}.`,
    fr: `Le dernier téléchargement a échoué (${r.fr}) ; les dernières valeurs sont gardées tant qu'elles sont actuelles. Nouvel essai à ${irishTime(at)}.`,
  }),
  lastRead: (at) => ({
    en: `Last download: ${irishTime(at)}.`,
    fr: `Dernier téléchargement : ${irishTime(at)}.`,
  }),
  notInFile: (ids) => ({
    en: `Not in the latest readings (unknown number, or out of service): ${ids.join(', ')}.`,
    fr: `Absente(s) des derniers relevés (numéro inconnu, ou hors service) : ${ids.join(', ')}.`,
  }),
  stale: (n) => ({
    en: `${n} station(s) without a reading of the last 2 hours: nothing published for them.`,
    fr: `${n} station(s) sans relevé des 2 dernières heures : rien n'est publié pour elles.`,
  }),
  refused: (ids) => ({
    en: `Not read: ${ids.join(', ')}. Only the stations 00001 to 41000 may be republished (waterlevel.ie API page).`,
    fr: `Non lue(s) : ${ids.join(', ')}. Seules les stations 00001 à 41000 peuvent être republiées (page API de waterlevel.ie).`,
  }),
  unresolved: (names) => ({
    en: `Not found or ambiguous, use the station number: ${names.join(', ')}.`,
    fr: `Introuvable ou ambigu, utilisez le numéro de la station : ${names.join(', ')}.`,
  }),
  tooMany: (max) => ({
    en: `Only the first ${max} stations are read.`,
    fr: `Seules les ${max} premières stations sont lues.`,
  }),
  storeUnreadable: {
    en: 'The /data folder cannot be read: values are published with their measurement date until it can.',
    fr: 'Le dossier /data est illisible : les valeurs sont publiées avec leur date de mesure tant qu’il ne l’est pas.',
  },
  configFailed: (at) => ({
    en: `The configuration could not be read from Gladys: new try at ${irishTime(at)}.`,
    fr: `La configuration n'a pas pu être lue depuis Gladys : nouvel essai à ${irishTime(at)}.`,
  }),
};
