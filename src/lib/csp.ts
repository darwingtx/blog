import { createHash } from 'node:crypto';

// Hash sha256 de un script inline en el formato que espera la CSP.
// Astro no hashea los scripts `is:inline`, así que se calcula aquí sobre el
// mismo texto que se renderiza con set:html y se inserta con Astro.csp.
export function scriptCspHash(script: string): `sha256-${string}` {
  return `sha256-${createHash('sha256').update(script).digest('base64')}`;
}
