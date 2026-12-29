---
title: "Agentes de IA en producción: lo que se rompe"
description: "Lecciones sobre agentes de IA en producción: herramientas no idempotentes, bucles, costos, seguridad y observabilidad antes de prometer autonomía."
date: 2026-12-26
tags: ["ia", "llms", "infraestructura"]
draft: false
lang: "es"
cover: "/covers/agentes.svg"
---

Los agentes de IA se ven muy bien en una demostración. Se les da una tarea, llaman a unas herramientas, razonan en voz alta y devuelven un resultado. Luego se conectan a un sistema real y empieza el entretenimiento: reintentos duplicados, bucles que queman presupuesto, permisos demasiado amplios y la pregunta de quién responde cuando el agente hace algo mal.

Después de varios meses desplegando agentes para tareas internas, estas son las cosas que se rompen primero y cómo las he ido corrigiendo.

## Las herramientas no son funciones puras

El primer fallo serio no fue del modelo: fue de una herramienta que creaba un ticket. El agente no recibió respuesta a tiempo, asumió que había fallado y reintentó. Resultado: dos tickets, luego cuatro. El modelo estaba haciendo lo razonable con la información que tenía.

La solución no es pedirle al prompt que no reintente. La solución es que las herramientas sean idempotentes: aceptar una clave de operación, devolver el resultado previo si la clave ya existe y documentar claramente qué significa éxito. Cuando las herramientas están bien diseñadas, el agente se vuelve mucho más aburrido, y aburrido es exactamente lo que quiero en producción.

## Los bucles y el presupuesto

Los agentes exploran. A veces demasiado. Un agente que decide qué comando ejecutar puede pasar veinte turnos intentando arreglar un error de permisos que no tiene forma de arreglar. Sin límites, eso termina en factura y en ruido.

Ahora cada ejecución tiene un presupuesto triple: número máximo de pasos, tokens máximos y tiempo máximo por tarea. Al agotarse cualquiera de los tres, el agente se detiene y devuelve un resumen de lo que intentó. No es un fracaso silencioso; es una parada controlada con estado para que una persona decida.

También agregué detección de repetición: si las últimas tres acciones son equivalentes, se corta el ciclo y se pide otro enfoque. Suena rudimentario, pero atrapa la mayoría de los bucles que vi en la práctica.

## Observabilidad o no existe

Un agente que solo deja un mensaje final es imposible de depurar. Necesito ver cada paso: prompt enviado, herramientas invocadas, parámetros, duración, tokens y resultado. No guardo necesariamente el contenido sensible completo, pero sí un identificador y metadatos suficientes para reconstruir la cadena.

Con trazas por ejecución aparecen patrones que a ojo no se ven. Por ejemplo, descubrí que el 70 % de las latencias altas venían de una herramienta de búsqueda que reintentaba en silencio. El modelo cargaba con la culpa de un problema de infraestructura.

## Seguridad: el agente también es un usuario

Cada agente necesita un conjunto mínimo de permisos. Nada de claves de administrador global para comodidad. Si un agente solo debe leer repositorios, su token no puede escribir ni borrar. Si debe proponer cambios, abre un pull request en lugar de empujar directo a la rama principal.

El otro riesgo es la inyección de prompts desde contenido externo. Un correo o una página web pueden contener instrucciones dirigidas al modelo. La defensa práctica es separar datos de instrucciones, validar las acciones con reglas fuera del modelo y pedir confirmación humana para operaciones destructivas o con costo.

## Evaluaciones antes que intuición

Al principio probaba cambios de prompt con tres casos a mano y la sensación de que “parecía mejor”. Eso no escala. Armé un conjunto pequeño de tareas representativas con resultados esperados y criterios de aceptación. No necesita ser un benchmark académico: diez o veinte casos reales ya detectan regresiones vergonzosas.

Cuando cambié el modelo base, la evaluación mostró que mejoraba en extracción de datos pero empeoraba en el uso de herramientas. Sin ese dato habría hecho el cambio por una demo brillante y habría roto el flujo que más usaba el equipo.

## La expectativa honesta

Un agente en producción no es un empleado autónomo. Es un componente con estado, herramientas, límites y supervisión. Cuando lo trato así, funciona bastante bien: acelera tareas repetitivas, deja trazas claras y falla de forma contenida. Cuando lo trato como magia, se rompe de formas creativas y siempre más caras de lo previsto.

La regla que me repito es sencilla: si no puedo explicar qué hace, cuánto cuesta y cómo se detiene, todavía no está listo para producción.
