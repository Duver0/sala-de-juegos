# Sala de juegos

Dinámica para elegir a qué jugar entre amigos. Todos escriben a la vez desde su celular.

- **Intercambio:** cada uno escribe un juego y recibe al azar el de otra persona, nunca el suyo.
- **Ruleta:** cada uno escribe hasta 5 juegos y el que salga lo juegan todos.

## Stack
HTML + JavaScript (`public/`), una función serverless en Vercel (`api/room.js`) y Postgres en Neon.

## Despliegue
1. Ejecutar `schema.sql` en la base de Neon.
2. Definir `DATABASE_URL` en Vercel.
3. Publicar el proyecto (sin framework ni paso de build).
