---
title: "Servir LLMs en clústeres de bajo costo con llama.cpp y prima.cpp"
description: "Cómo uso mi fork de llama.cpp y prima.cpp para repartir modelos entre máquinas modestas sin depender de una GPU carísima."
date: 2026-12-20
tags: ["llms", "ia", "infraestructura"]
draft: false
lang: "es"
cover: "/covers/cluster.svg"
---

La conversación sobre modelos de lenguaje suele empezar con una pregunta equivocada: qué GPU hace falta. Durante meses estuve dando vueltas a la misma idea desde otro ángulo: si tengo varias máquinas modestas conectadas en casa, ¿por qué no repartir el modelo entre ellas en lugar de comprar una tarjeta que cuesta más que todo el laboratorio?

Ese es el origen de mi fork de `llama.cpp` y de `prima.cpp`, una capa pequeña para coordinar inferencia distribuida entre nodos con memoria muy distinta. No es magia ni un reemplazo de vLLM para cargas masivas; es una herramienta práctica para servir modelos abiertos en hardware que ya está encendido.

## El problema real: memoria, no solo cómputo

Un modelo de 70 mil millones de parámetros en cuantización Q4 necesita alrededor de 40 GB solo para los pesos. En una máquina con 32 GB de RAM y una GPU de 12 GB no cabe. Pero si divido las capas entre dos o tres nodos, la suma de memoria sí alcanza. El cuello de botella se mueve entonces a la red y a la latencia de sincronización.

`prima.cpp` se encarga de tres cosas concretas: descubrir nodos, asignar rangos de capas según la memoria disponible y mantener un búfer de tokens para que la generación no se detenga en cada salto. La primera versión era un script de shell glorificado. La segunda ya usa sockets TCP con un protocolo binario mínimo y un heartbeats cada dos segundos.

## Qué hay en el clúster

No hay nada exótico. Tres máquinas:

- Un servidor pequeño con un Ryzen de ocho núcleos, 64 GB de RAM y una RTX 3060 de 12 GB.
- Una mini PC con 32 GB de RAM y gráficos integrados, que aporta memoria y algo de cómputo.
- Un nodo antiguo con 16 GB de RAM que uso como coordinador y para tareas auxiliares.

La regla que aprendí es que la memoria heterogénea importa más que la velocidad bruta. Al principio repartía las capas de forma uniforme y el nodo más lento frenaba a todos. Ahora el planificador mide tokens por segundo en un pequeño benchmark de arranque y asigna más capas a quien responde mejor, dejando al resto como apoyo.

## Cómo se usa

La configuración vive en un archivo YAML y el arranque es aburrido a propósito:

```bash
prima-server --model qwen2.5-32b-q4_k_m.gguf \
  --nodes nodes.yaml --port 8080 --ctx 8192
```

`llama.cpp` sigue haciendo el trabajo de siempre: tokenización, KV cache y kernels. Mi fork agrega el reparto de capas y una API compatible con OpenAI para que los clientes no se enteren de que hay varias máquinas detrás. El endpoint `/v1/chat/completions` funciona con streaming normal y con el formato de herramientas.

En un modelo de 32B con Q4_K_M obtengo entre 8 y 12 tokens por segundo en generación sostenida, con picos de 15 en prompts cortos. No compite con una H100, pero para uso personal, pruebas de agentes y resúmenes de documentos es suficiente. La latencia del primer token suele quedar entre 900 ms y 1,8 s según el largo del contexto.

## Lo que no funciona y lo que aprendí

Hay límites que conviene decir en voz alta. La red importa muchísimo: cuando pasé de Wi-Fi a Ethernet, el tiempo por token bajó casi a la mitad. También descubrí que el KV cache crece rápido con contextos largos, así que limito el contexto a 8K por defecto y dejo que cada cliente pida menos si no lo necesita.

Otra lección fue operativa. Al principio reiniciaba todo el clúster cuando un nodo se caía. Ahora el coordinador detecta la ausencia, reduce el reparto y responde con un error claro si no hay capacidad suficiente. Prefiero un mensaje honesto a una generación corrupta.

> La inferencia distribuida en hardware casero no resuelve la escala. Resuelve la pregunta de si necesitas alquilar algo cada vez que quieres probar una idea.

## Por qué sigo con esto

Porque me permite aprender cómo funcionan los modelos por dentro sin esconder todo detrás de una API facturada por token. Veo la memoria, los hilos, la red y las decisiones de cuantización. Y porque en un homelab la restricción es una maestra: obliga a medir, simplificar y aceptar que el mejor sistema no es el más grande, sino el que entiendo lo suficiente para reparar un martes cualquiera.
