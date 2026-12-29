---
title: "Cómo sirvo chewi.dev desde mi homelab"
description: "Docker, nginx, Cloudflare Tunnel y un flujo simple de git push para mantener chewi.dev y este blog en línea sin abrir puertos en casa."
date: 2026-12-22
tags: ["homelab", "infraestructura", "seguridad"]
draft: false
lang: "es"
cover: "/covers/homelab.svg"
---

Cuando alguien me pregunta dónde vive chewi.dev, la respuesta suele sorprenderle: en una máquina que está en mi casa, junto al escritorio. No hay un VPS alquilado ni un panel compartido. Hay un servidor Ubuntu, Docker, nginx y un túnel que me ahorra la parte más incómoda de exponer servicios domésticos a internet.

Este texto es un resumen de cómo está montado hoy, con los errores incluidos, porque los errores explican casi todas las decisiones.

## La regla número uno: no abrir puertos

Lo primero que descarté fue el reenvío de puertos en el router. No porque sea imposible, sino porque convierte cada servicio nuevo en una tarea de firewall, certificados y vigilancia. En su lugar uso Cloudflare Tunnel: un contenedor conecta mi servidor con la red de Cloudflare y publica el dominio sin que mi IP doméstica quede expuesta.

El túnel tiene varias ventajas prácticas:

- No necesito saber mi IP pública ni actualizar registros DNS cuando cambia.
- TLS se termina en el borde y yo sirvo HTTP plano dentro de la red Docker.
- Puedo exponer solo los hostnames que declaro; el resto no existe.
- Los logs de acceso llegan ordenados sin montar un analizador propio.

También tiene una contraparte: dependo de un tercero y debo cuidar los tokens del túnel como si fueran contraseñas. Los guardo fuera del repositorio y los monto como secretos de Docker.

## Del git push al contenedor

El flujo de despliegue es deliberadamente simple. Escribo, hago commit y empujo a GitHub. En el servidor, un pequeño cron revisa el repositorio cada pocos minutos; si hay cambios, ejecuta `git pull --ff-only` y reconstruye la imagen. Para no tirar el sitio mientras compila, el build ocurre en una etapa separada y el contenedor nuevo arranca cuando la imagen está lista.

Así se ve la parte esencial del `Dockerfile`:

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
```

La imagen final solo contiene nginx y los archivos estáticos. No queda Node en producción, no hay `node_modules` en la capa final y un contenedor roto se reemplaza en segundos. El `nginx.conf` tiene gzip, caché larga para los archivos con hash de Astro y `try_files $uri $uri/ =404` para que una ruta inexistente devuelva un 404 de verdad.

Para este blog la configuración es la misma, solo cambia el subdominio. El sitio de chewi.dev y blog.chewi.dev comparten servidor y túnel, pero son proyectos separados: si rompo el blog, la página principal sigue en pie.

## Seguridad sin paranoia innecesaria

No tengo un SOC en el cuarto. Tengo medidas proporcionales a lo que expongo:

1. El servidor solo acepta SSH por clave, sin contraseñas, y con un usuario que no es root.
2. Docker publica únicamente los puertos necesarios en loopback o en la red interna.
3. La base de datos de WordPress y cualquier servicio con estado viven en volúmenes con permisos restringidos.
4. Hago copias automáticas de los volúmenes y de la configuración del túnel a un disco externo y a almacenamiento remoto cifrado.
5. Reviso los contenedores con imágenes actualizadas de forma periódica, no cada noche.

La copia de seguridad es la parte que más veces me salvó. Un `docker compose down -v` ejecutado con prisa enseña rápido el valor de tener un respaldo probado.

## Lo que cambiaría

Si tuviera que empezar de nuevo, separaría antes los datos de los servicios y documentaría los secretos desde el primer día. También mediría el consumo eléctrico del conjunto desde el principio; un homelab que crece sin control termina siendo una estufa cara.

Pero el balance es bueno. Aprendo de redes, TLS, contenedores y operación real con un dominio que uso a diario. Y cuando algo falla, no abro un ticket: abro una terminal, miro los logs y lo arreglo. Eso, para mí, vale más que cualquier panel de administración.
