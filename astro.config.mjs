// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readFileSync } from 'node:fs';

const site = 'https://learn.ratishfolio.com';

// Drafts and future-dated posts are left out of the build, and Starlight fails on sidebar slugs without a page.
const frontmatter = (slug) => {
  const file = ['md', 'mdx'].map((ext) => new URL(`./src/content/docs/${slug}.${ext}`, import.meta.url)).find(existsSync);
  return file ? (readFileSync(file, 'utf8').match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '') : undefined;
};
const dateOf = (fm) => fm.match(/^date:\s*["']?(.+?)["']?\s*$/m)?.[1];

const released = (slug) => {
  const fm = frontmatter(slug);
  if (fm === undefined || /^draft:\s*true\s*$/m.test(fm)) return false;
  const date = dateOf(fm);
  return !date || new Date(date).getTime() <= Date.now();
};

export default defineConfig({
  site,
  integrations: [
    sitemap({
      serialize(item) {
        const date = dateOf(frontmatter(new URL(item.url).pathname.replace(/^\/|\/$/g, '')) ?? '');
        if (date) item.lastmod = new Date(date).toISOString();
        return item;
      },
    }),
    starlight({
      title: 'AI Engineering Notes',
      description: 'Learning AI engineering in public, one topic at a time.',
      defaultLocale: 'en',
      logo: {
        light: './src/assets/logo-light.svg',
        dark: './src/assets/logo-dark.svg',
        alt: 'AI Engineering Notes',
      },
      head: [
        ...['ibm-plex-sans-latin-400-normal', 'newsreader-latin-wght-normal'].map((font) => ({
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/fonts/${font}.woff2`, crossorigin: '' },
        })),
        { tag: 'script', attrs: { src: '/pane-resize.js' } },
        { tag: 'script', attrs: { src: '/track.js', defer: true } },
        {
          tag: 'script',
          attrs: {
            type: 'module',
            src: 'https://static.cloudflareinsights.com/beacon.min.js',
            'data-cf-beacon': JSON.stringify({ token: 'f4514f485a994bb9b3ba88b2947bd77b' }),
          },
        },
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon-32.png', sizes: '32x32', type: 'image/png' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#f6f1e7', media: '(prefers-color-scheme: light)' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#12100d', media: '(prefers-color-scheme: dark)' } },
        { tag: 'meta', attrs: { name: 'google-site-verification', content: 'WwRrUvB9n4SV1ozebr73-snX6vIwH40nF2IQNz9Y6v0' } },
        { tag: 'meta', attrs: { name: 'twitter:site', content: '@ratishtwts' } },
        { tag: 'meta', attrs: { name: 'twitter:creator', content: '@ratishtwts' } },
        { tag: 'meta', attrs: { property: 'og:image', content: `${site}/og-default.png` } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: 'AI Engineering Notes: learn AI engineering, one topic at a time' } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: `${site}/og-default.png` } },
        { tag: 'meta', attrs: { name: 'twitter:image:alt', content: 'AI Engineering Notes: learn AI engineering, one topic at a time' } },
        {
          tag: 'script',
          attrs: { type: 'application/ld+json' },
          content: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: 'AI Engineering Notes',
            url: site,
            description: 'Learning AI engineering in public, one topic at a time.',
            inLanguage: 'en',
            author: { '@type': 'Person', name: 'Ratish Jain', url: 'https://www.ratishfolio.com', sameAs: ['https://x.com/ratishtwts', 'https://github.com/ratishjain12'] },
          }),
        },
      ],
      routeMiddleware: './src/routeData.ts',
      social: [
        { icon: 'x.com', label: 'X', href: 'https://x.com/ratishtwts' },
        { icon: 'github', label: 'GitHub', href: 'https://github.com/ratishjain12/ai-engineering-notes' },
      ],
      components: { Footer: './src/components/Footer.astro', PageTitle: './src/components/PageTitle.astro' },
      customCss: ['./src/styles/global.css'],
      sidebar: [
        { label: 'Quick Start', items: [{ label: 'Star, Fork & Clone', slug: 'quick-start' }] },
        {
          label: 'Large Language Models',
          items: [
            { label: 'Overview', slug: 'llms' },
            ...[
              { label: 'Day 01 · Attention', slug: 'llms/attention' },
              { label: 'Day 02 · KV Cache', slug: 'llms/kv-cache' },
              { label: 'Day 03 · Speculative Decoding', slug: 'llms/speculative-decoding' },
              { label: 'Day 04 · Quantization', slug: 'llms/quantization' },
              { label: 'Day 05 · Fine Tuning', slug: 'llms/fine-tuning' },
              { label: 'Day 06 · Mixture of Experts', slug: 'llms/mixture-of-experts' },
            ].filter(({ slug }) => released(slug)),
          ],
        },
        {
          label: 'Agents',
          items: [
            { label: 'Overview', slug: 'agents' },
            ...[
              { label: 'Day 07 · Agent Loop', slug: 'agents/agent-loop' },
              { label: 'Day 08 · Tool Calling', slug: 'agents/tool-calling' },
              { label: 'Day 09 · Context Engineering', slug: 'agents/context-engineering' },
              { label: 'Day 10 · Agent Memory', slug: 'agents/agent-memory' },
              { label: 'Day 11 · Planning and Task Decomposition', slug: 'agents/planning-and-task-decomposition' },
              { label: 'Day 12 · Model Context Protocol', slug: 'agents/model-context-protocol' },
              { label: 'Day 13 · Human-in-the-Loop', slug: 'agents/human-in-the-loop' },
              { label: 'Day 14 · Agent Workflows and Multi-Agent Systems', slug: 'agents/agent-workflows-and-multi-agent-systems' },
              { label: 'Day 15 · Agent Reliability and Failure Recovery', slug: 'agents/agent-reliability-and-failure-recovery' },
              { label: 'Day 16 · Agent Evaluation', slug: 'agents/agent-evaluation' },
              { label: 'Day 17 · Retrieval-Augmented Generation', slug: 'agents/rag' },
              { label: 'Day 18 · LLM Evaluation', slug: 'agents/llm-evaluation' },
            ].filter(({ slug }) => released(slug)),
          ],
        },
      ],
    }),
  ],

  adapter: cloudflare({
    prerenderEnvironment: 'node',
  }),

  vite: {
    plugins: [tailwindcss()],
  },
});
