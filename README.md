# OlimpiaDAs

Marcador de las olimpiadas del equipo. Necesita Node 24 y no hay nada que instalar.

    npm start          # http://localhost:3000 y http://localhost:3000/admin
    npm test

- El correo y la contraseña de admin están en `.env` (no se sube a git).
- Para abrirlo desde el móvil en la misma wifi: `HOST=0.0.0.0 npm start` y entra en `http://IP-de-tu-ordenador:3000`.
- Los datos y las fotos se guardan en `data/`. Copiar esa carpeta es hacer una copia de seguridad.

## Puntuación

- Liguilla: cada pareja de equipos juega una vez en fútbol, baloncesto, balón prisionero, voleibol y béisbol.
- Ganar 3, empatar 1, perder 0. Los empates se pueden desactivar desde Ajustes.
- Bolos: una partida con los 4 equipos, 3, 2, 1 y 0 según el puesto. Si dos empatan a bolos, ambos se llevan los puntos del puesto más alto.
- Empate en la general: punto de oro, que el admin apunta en Resultados.
