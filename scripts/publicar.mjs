#!/usr/bin/env node
// Publica el blog en un solo comando: comprueba git, construye, hace commit y push,
// sincroniza el código al stack del homelab, sube la imagen y verifica el servicio.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STACK_DIR = '/opt/homelab/stacks/blog';
const APP_SRC = join(STACK_DIR, 'app-src');
const COMPOSE_FILE = join(STACK_DIR, 'compose.yml');
const URL_LOCAL = 'http://127.0.0.1:8085/';

// Archivos que se copian tal cual a app-src (además de src/ y public/ vía rsync).
const ARCHIVOS_COPIA = [
  'astro.config.mjs',
  'Dockerfile',
  'nginx.conf',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  '.dockerignore',
  'README.md',
  'SPEC.md',
  'SPEC-2.md',
  'SPEC-3.md',
  'SPEC-4.md',
  'SPEC-5.md',
  'SPEC-7.md',
  'SPEC-8.md',
  'SPEC-9.md',
  'SPEC-10.md',
  'SPEC-11.md',
  'SPEC-12.md',
  'entrypoint.sh',
];

// Carpetas que se sincronizan con rsync (además de src/ y public/).
const CARPETAS_RSYNC = ['admin/', 'editor/'];

const asunto = process.argv[2]?.trim();
const mensajeCommit = asunto ? `post: ${asunto}` : 'post: actualización del blog';

// Ejecuta un comando del sistema y aborta con error si falla.
function ejecutar(cmd, args, opciones = {}) {
  const { cwd = root, capturar = false } = opciones;
  const resultado = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: capturar ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  });

  if (resultado.error) {
    throw new Error(`No se pudo ejecutar ${cmd}: ${resultado.error.message}`);
  }
  if (resultado.status !== 0) {
    if (capturar && resultado.stderr) process.stderr.write(resultado.stderr);
    throw new Error(`Falló "${cmd} ${args.join(' ')}" (código de salida ${resultado.status}).`);
  }
  return resultado;
}

// Comprobación "clean-ish": repo válido, rama main, sin conflictos ni operación a medias y con cambios.
function comprobarGit() {
  const repo = ejecutar('git', ['rev-parse', '--is-inside-work-tree'], { capturar: true });
  if (repo.stdout.trim() !== 'true') {
    throw new Error('El directorio actual no está dentro de un repositorio git.');
  }

  const ramaRes = ejecutar('git', ['branch', '--show-current'], { capturar: true });
  const rama = ramaRes.stdout.trim();
  if (rama !== 'main') {
    throw new Error(`Debes estar en la rama main para publicar (rama actual: ${rama || 'detached HEAD'}).`);
  }

  const conflictos = ejecutar('git', ['ls-files', '-u'], { capturar: true });
  if (conflictos.stdout.trim()) {
    throw new Error('Hay conflictos sin resolver en el repositorio.');
  }

  // Detecta operaciones de git a medias (merge, rebase, cherry-pick) antes de commitear.
  const gitDirRes = ejecutar('git', ['rev-parse', '--git-dir'], { capturar: true });
  const gitDir = resolve(root, gitDirRes.stdout.trim() || '.git');
  const enCurso = ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply'];
  for (const marca of enCurso) {
    if (existsSync(join(gitDir, marca))) {
      throw new Error(`Hay una operación de git en curso (${marca}). Termínala o abórdala antes de publicar.`);
    }
  }

  const estado = ejecutar('git', ['status', '--porcelain'], { capturar: true });
  if (!estado.stdout.trim()) {
    throw new Error('No hay cambios para publicar.');
  }
}

// Sube en uno el número de la etiqueta blog-web:1.0.N en compose.yml.
function subirTagCompose() {
  const contenido = readFileSync(COMPOSE_FILE, 'utf8');
  const coincidencias = [...contenido.matchAll(/blog-web:1\.0\.(\d+)/g)];
  if (coincidencias.length !== 1) {
    throw new Error(`Se esperaba una única etiqueta blog-web:1.0.N en ${COMPOSE_FILE} y se encontraron ${coincidencias.length}.`);
  }
  const actual = Number(coincidencias[0][1]);
  if (!Number.isSafeInteger(actual)) {
    throw new Error(`Etiqueta actual inválida en ${COMPOSE_FILE}: ${coincidencias[0][0]}`);
  }
  const nueva = `blog-web:1.0.${actual + 1}`;
  const actualizado = contenido.replace(/blog-web:1\.0\.\d+/g, nueva);
  writeFileSync(COMPOSE_FILE, actualizado, 'utf8');
  console.log(`Etiqueta actualizada: ${coincidencias[0][0]} → ${nueva}`);
}

// Sincroniza src/ y public/ con rsync y copia los archivos de configuración.
function sincronizarAppSrc() {
  mkdirSync(APP_SRC, { recursive: true });

  ejecutar('rsync', ['-a', '--delete', 'src/', join(APP_SRC, 'src/')]);
  ejecutar('rsync', ['-a', '--delete', 'public/', join(APP_SRC, 'public/')]);
  for (const carpeta of CARPETAS_RSYNC) {
    if (existsSync(join(root, carpeta))) {
      ejecutar('rsync', ['-a', '--delete', carpeta, join(APP_SRC, carpeta)]);
    }
  }

  for (const archivo of ARCHIVOS_COPIA) {
    const origen = join(root, archivo);
    if (!existsSync(origen)) {
      throw new Error(`No existe el archivo requerido: ${origen}`);
    }
    copyFileSync(origen, join(APP_SRC, archivo));
  }
  console.log(`Código sincronizado en ${APP_SRC}`);
}

// Verifica el servicio local y muestra el código HTTP; falla si no responde bien.
function comprobarServicio() {
  // El contenedor recién recreado tarda un segundo en aceptar conexiones: reintenta.
  let estado = '';
  let error = '';
  for (let intento = 1; intento <= 10; intento++) {
    const resultado = spawnSync(
      'curl',
      ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '5', URL_LOCAL],
      { cwd: root, encoding: 'utf8' },
    );
    estado = (resultado.stdout || '').trim();
    error = (resultado.stderr || '').trim();
    if (/^[23]\d\d$/.test(estado)) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  console.log(`Estado HTTP de ${URL_LOCAL}: ${estado || 'vacío'}`);
  if (!/^[23]\d\d$/.test(estado)) {
    if (error) process.stderr.write(`${error}\n`);
    throw new Error(`El servicio respondió con un estado inesperado: ${estado || 'vacío'}.`);
  }
}

function main() {
  console.log('1/6 Comprobando estado de git…');
  comprobarGit();

  console.log('2/6 Construyendo el sitio…');
  ejecutar('npm', ['run', 'build']);

  console.log('3/6 Creando commit y haciendo push…');
  ejecutar('git', ['add', '-A']);
  ejecutar('git', ['commit', '-m', mensajeCommit]);
  ejecutar('git', ['push', 'origin', 'main']);

  console.log('4/6 Sincronizando app-src y actualizando compose.yml…');
  sincronizarAppSrc();
  subirTagCompose();

  console.log('5/6 Reconstruyendo y levantando el contenedor…');
  ejecutar('docker', ['compose', 'build'], { cwd: STACK_DIR });
  ejecutar('docker', ['compose', 'up', '-d'], { cwd: STACK_DIR });

  console.log('6/6 Comprobando el servicio local…');
  comprobarServicio();
  console.log('Publicación completada.');
}

try {
  main();
} catch (error) {
  console.error(`Error al publicar: ${error.message}`);
  process.exit(1);
}