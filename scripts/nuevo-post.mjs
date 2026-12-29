#!/usr/bin/env node
// Crea un esqueleto de post en src/content/blog/YYYY-MM-DD-slug.md
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const titulo = process.argv.slice(2).join(' ').trim();

if (!titulo) {
  console.error('Uso: node scripts/nuevo-post.mjs "Mi título"');
  process.exit(1);
}

// Convierte el título a slug: minúsculas, sin tildes, separado por guiones.
const slug = titulo
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '') || 'post';

const ahora = new Date();
const year = ahora.getFullYear();
const month = String(ahora.getMonth() + 1).padStart(2, '0');
const day = String(ahora.getDate()).padStart(2, '0');
const fecha = `${year}-${month}-${day}`;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'src', 'content', 'blog');
const archivo = join(dir, `${fecha}-${slug}.md`);

mkdirSync(dir, { recursive: true });

// JSON.stringify produce un escalar YAML entre comillas dobles válido:
// escapa comillas, barras invertidas, saltos de línea y caracteres de control.
const tituloYaml = JSON.stringify(titulo);

const contenido = `---
title: ${tituloYaml}
description: "Escribe aquí una descripción de hasta 200 caracteres."
date: ${fecha}
tags: []
draft: true
lang: "es"
---

Empieza a escribir aquí.
`;

// flag 'wx' crea el archivo solo si no existe: nunca sobrescribe.
try {
  writeFileSync(archivo, contenido, { encoding: 'utf8', flag: 'wx' });
} catch (err) {
  if (err.code === 'EEXIST') {
    console.error(`El archivo ya existe: ${archivo}`);
    process.exit(1);
  }
  throw err;
}
console.log(archivo);
