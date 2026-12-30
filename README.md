# Sala de juegos

Dinámica para elegir a qué jugar entre amigos. Todos escriben a la vez desde su celular.

- **Intercambio:** cada uno escribe un juego y recibe al azar el de otra persona, nunca el suyo.
- **Ruleta:** el anfitrión elige cuántos juegos escribe cada uno (1 a 10) y el que salga lo juegan todos.

Cada nombre es único por sala. El navegador recuerda tu lugar; desde otro dispositivo,
entra con el mismo nombre para recuperarlo (cuando la sesión anterior lleve 10 s desconectada).

## Stack
HTML + JavaScript (`public/`), una función serverless en Vercel (`api/room.js`) y Postgres en Neon.

## Despliegue
1. Ejecutar `schema.sql` en la base de Neon.
2. Definir `DATABASE_URL` en Vercel.
3. Publicar el proyecto (sin framework ni paso de build).
