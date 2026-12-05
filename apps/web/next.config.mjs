import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A versão do build. Tem de ser IGUAL em todos os processos que lêem este
 * ficheiro (workers do build e `next start`) — com `Date.now()` directo o
 * browser e o servidor ficavam com números diferentes e o POS recarregava-se
 * sem parar (apanhado no CI, 24 Set). E no Railway (Railpack) o build não tem
 * git nem RAILWAY_GIT_COMMIT_SHA.
 *
 * Por isso: o primeiro processo de cada build decide a versão (commit, se
 * houver; senão a hora) e grava-a em `.app-build-version`; todos os outros —
 * incluindo o `next start` no mesmo deploy — lêem-na daí. O script `build`
 * apaga o ficheiro antes de começar: cada build, versão nova.
 */
const VERSION_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.app-build-version');

function lerVersao() {
  try {
    return readFileSync(VERSION_FILE, 'utf8').trim();
  } catch {
    return '';
  }
}

function buildVersion() {
  const gravada = lerVersao();
  if (gravada) return gravada;
  let versao = process.env.RAILWAY_GIT_COMMIT_SHA || '';
  if (!versao) {
    try {
      versao = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      versao = '';
    }
  }
  if (!versao) versao = `build-${Date.now()}`;
  try {
    // 'wx': só o primeiro a chegar escreve; os outros usam o que ficou gravado.
    writeFileSync(VERSION_FILE, versao, { flag: 'wx' });
    return versao;
  } catch {
    return lerVersao() || versao;
  }
}

/**
 * Headers de segurança em todas as respostas (auditoria REA, 13/10/2026: o
 * hawsmash.com não enviava nenhum). Sem CSP de scripts por agora — GTM, Pixel,
 * Typekit e Paysuite precisam de uma lista própria testada em staging; aqui só
 * `frame-ancestors`, que não toca em nada do que a página carrega.
 * HSTS sem includeSubDomains: não sabemos se todos os subdomínios têm HTTPS.
 */
const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(self)' },
];

/**
 * Fotos e logos em /public/assets: o telemóvel guarda-os uma semana e, depois
 * disso, ainda os mostra enquanto confirma em fundo. Sem isto saíam com
 * `max-age=0` e cada visita voltava a pedir tudo ao servidor nos EUA. Uma foto
 * que muda leva nome novo (`-v2`), como já se faz, para não esperar a semana.
 */
const ASSET_CACHE = [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' }];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      { source: '/assets/:path*', headers: ASSET_CACHE },
    ];
  },
  // O POS compara esta versão com a de `/api/version` e recarrega-se quando há
  // deploy novo (lib/pos/app-update.ts).
  env: {
    NEXT_PUBLIC_APP_BUILD: buildVersion(),
  },
  transpilePackages: ["@delivery/core", "@delivery/fiscal", "@delivery/payments", "@delivery/receipt", "@delivery/whatsapp"],
  images: {
    // AVIF primeiro: nas fotos do cardápio pesa 30–50 % menos que o WebP
    // (batata frita a 828 px: 41 KB contra 89 KB). Custa CPU só na primeira
    // vez de cada tamanho, depois sai da cache do servidor. Precisa do `sharp`
    // (dependência do web): sem ele o Next usa o squoosh, muito mais lento.
    formats: ['image/avif', 'image/webp'],
    // A foto optimizada fica 30 dias no telemóvel (o padrão eram 60 s, e cada
    // visita voltava a perguntar ao servidor). As fotos novas têm nome novo:
    // o upload gera um nome único e os assets mudam para `-v2`.
    minimumCacheTTL: 60 * 60 * 24 * 30,
    // Fotos de produto vêm do Storage do Supabase do cliente (whitelabel);
    // o demo usa também assets locais (/assets/*) e, no protótipo, Unsplash.
    remotePatterns: [
      { protocol: "https", hostname: "**.supabase.co" },
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
  },
};

export default nextConfig;
