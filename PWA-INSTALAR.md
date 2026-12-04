# XPS Manager como app instalável (PWA)

## O que foi adicionado
- `public/sw.js` — service worker (cache para abrir offline)
- `public/icons/` — ícones 192, 512 e maskable (exigidos pelo Chrome)
- `src/components/register-sw.tsx` — registra o service worker (só em produção)
- `scripts/grok-pwa-shared.mjs` — manifest com nome "XPS Manager", cores e ícones novos
- `src/routes/__root.tsx` — chama o registro do service worker
- `.gitignore` — evita subir `.vercel`, `node_modules` e `attachments/` (zip de 7 MB)

## Como publicar (Vercel, grátis)
1. Suba este projeto no GitHub (substitua os arquivos do repositório).
2. Em vercel.com → **Add New → Project** → escolha o repositório.
3. Deixe as configurações padrão e clique em **Deploy**.
4. Abra o endereço `https://seu-app.vercel.app` no Chrome.

## Como instalar
- **Android (Chrome):** menu ⋮ → **Instalar app** (ou **Adicionar à tela inicial**).
- **Computador (Chrome):** ícone de instalar na barra de endereço, ou menu ⋮ → **Transmitir, salvar e compartilhar → Instalar página como app**.

## Observações
- O Chrome só oferece instalar em HTTPS (a Vercel já entrega).
- Depois da primeira visita o app abre offline.
- Para forçar atualização do cache da página, aumente `SHELL_CACHE` em `public/sw.js`.
- Web MIDI / WebUSB funcionam no Chrome, mas o recurso Android nativo (pasta `android/`) é outro caminho e não faz parte do PWA.
