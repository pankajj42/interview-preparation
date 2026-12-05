import { buildSearchIndex } from '@/lib/catalog';

export const dynamic = 'force-static'; // written once at build time to out/search-index.json

export function GET() {
  return Response.json(buildSearchIndex());
}
