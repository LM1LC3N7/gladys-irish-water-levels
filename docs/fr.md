# Irish Water Levels (niveaux d'eau en Irlande)

**Pas un système d'alerte de crue** : suivez les alertes officielles (Met
Éireann, votre collectivité, floodinfo.ie). Intégration non officielle, sans
lien avec l'Office of Public Works (OPW) ni approuvée par lui. Elle n'a **jamais
été testée** par une vraie installation Gladys pour l'instant.

Pour chaque station choisie, elle amène dans Gladys le niveau d'eau, le niveau
au-dessus de l'Ordnance Datum et la température au capteur, tels que publiés
sur [waterlevel.ie](https://waterlevel.ie/) (données ouvertes de l'OPW,
stations hydrométriques d'Irlande). Données ouvertes publiques : ni compte, ni
clé.

## Attribution et avertissement

Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.)

Les données sont provisoires et non vérifiées : lisez
l'[avertissement de waterlevel.ie](https://waterlevel.ie/) (page d'accueil)
avant de vous en servir. L'OPW et son logo sont des marques de l'Office of
Public Works ; cette intégration non officielle n'est ni affiliée ni approuvée
par lui, et n'utilise aucun logo de l'OPW ni de l'État.

## Configuration

1. **Stations** : les numéros de stations (5 chiffres, comme sur
   waterlevel.ie, ex. `25017, 07012`) ou leurs noms, séparés par des virgules,
   20 au maximum. Un nom doit désigner une seule station. Le bouton
   **Chercher des stations** donne les numéros (dans le dernier fichier
   téléchargé : aucun téléchargement de plus).
2. **Intervalle de lecture** : 15 minutes par défaut et au minimum.
   waterlevel.ie demande aux programmes de ne pas télécharger son fichier plus
   souvent que toutes les 15 minutes, et ajoute des données environ toutes les
   15 minutes.

Seules les stations numérotées **00001 à 41000** peuvent être republiées ; les
autres demandent l'accord exprès de l'OPW, l'intégration ne les lit donc
jamais (le statut liste les numéros refusés).

Enregistrez : les stations apparaissent dans l'onglet **Découverte** une fois
le fichier lu.

## Ce que vous obtenez, par station

| Fonction                 | Unité | Source (capteur de waterlevel.ie)                                                  |
| ------------------------ | ----- | ---------------------------------------------------------------------------------- |
| Water level (m)          | m     | `0001`, le niveau à l'échelle                                                      |
| Water level (m OD)       | m     | `OD`, le niveau au-dessus de l'Ordnance Datum (Poolbeg ou Malin : voir la station) |
| Sensor temperature       | °C    | `0002`, la température au capteur : **pas celle de l'eau**                         |
| Measured at (Irish time) | texte | l'heure du relevé du niveau (sinon des autres valeurs), GMT ou IST                 |

- Une station sans un capteur n'a pas la fonction correspondante. Une
  température d'exactement 0,000 est la façon dont une station sans sonde de
  température apparaît dans le fichier : elle reste inconnue, jamais 0 °C.
- Une valeur de plus de 3 heures n'est pas publiée (le statut dit combien de
  stations n'en ont pas). Une valeur inconnue reste inconnue : jamais 0.
- Une nouvelle mesure de l'heure est publiée comme valeur en direct (une scène
  peut y réagir). Toute autre publication (un appareil tout juste créé, une
  reconnexion à Gladys, une mesure arrivée en retard) porte sa date de mesure
  et ne lance aucune scène ; une mesure confirmée par Gladys n'est pas
  republiée comme nouvelle, même après un redémarrage, tant que `/data` est
  inscriptible.

## Le téléchargement

Un seul fichier contient toutes les stations :
`https://waterlevel.ie/geojson/latest/`, environ 750 Ko, lu une fois par
intervalle, quel que soit le nombre de stations. L'intégration ne le lit pas
plus tôt : ni au redémarrage (l'heure est écrite dans `/data` avant le
téléchargement), ni à une reconnexion, ni à une nouvelle configuration, ni sur
un clic. Après un échec (429, 5xx, un refus, une erreur réseau, un fichier
illisible), l'essai suivant attend 15 minutes, puis 30, 60… jusqu'à 6 heures,
et jamais moins que le `Retry-After` du serveur (lui-même plafonné à 6
heures). Les dernières valeurs restent
tant qu'elles sont actuelles.

Si `/data` est illisible, l'intégration attend un intervalle avant son premier
téléchargement (ce peut être une boucle de redémarrage), n'écrit rien par-dessus
le fichier, et publie les valeurs avec leur date de mesure tant qu'elle ne peut
pas le relire (essai toutes les 10 secondes).

**Demande de courtoisie de l'OPW** : « As a courtesy, we request that you
inform OPW at this email address of your intention to access the data in this
way, and of the ip address and url of your server(s): waterlevel@opw.ie ».
Chaque Gladys télécharge le fichier elle-même : vous pouvez leur écrire si
vous le souhaitez. L'intégration n'envoie rien en votre nom.

## Actions

- **Tester les stations** : le statut et les dernières valeurs de chaque
  station. Télécharge le fichier seulement si l'intervalle est écoulé.
- **Chercher des stations** : les stations dont le nom ou le numéro contient
  vos mots.

## Statut

Le statut de l'intégration dit combien de stations ont une valeur actuelle,
l'heure du dernier téléchargement, pourquoi le dernier a échoué et quand a
lieu le prochain essai, et quelles entrées ont été refusées ou introuvables ;
une fois des stations choisies, il se termine par l'attribution.
