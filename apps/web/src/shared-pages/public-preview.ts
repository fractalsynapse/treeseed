import type { PublicLibrary } from './public-library-types.ts';

export async function publicPreview(library: PublicLibrary, request: Request, selected: string[]) {
  try {
    return await library.preview(request, selected);
  } catch {
    return null;
  }
}
