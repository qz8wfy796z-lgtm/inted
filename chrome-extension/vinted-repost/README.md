# Vinted Repost Bridge

Extension Chrome locale pour declencher un repost Vinted depuis le dashboard local.

## Chargement

1. Ouvre `chrome://extensions`
2. Active `Mode developpeur`
3. Clique sur `Charger l'extension non empaquetee`
4. Selectionne ce dossier :

`C:\Users\gabin\OneDrive\Bureau\ne projet\chrome-extension\vinted-repost`

## Ce que fait l'extension

- detecte le clic `Reposte` depuis le dashboard sur `localhost` ou `127.0.0.1` quel que soit le port
- recupere la tache de repost preparee par l'API locale
- ouvre la page d'edition Vinted de l'annonce
- tente de creer la nouvelle annonce avec les memes infos/photos
- tente ensuite de supprimer l'ancienne annonce

## Limite actuelle

Si Vinted active sa protection anti-bot sur la session courante, l'extension renvoie l'erreur exacte au dashboard.
