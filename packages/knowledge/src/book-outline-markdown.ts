import MarkdownIt from 'markdown-it';

const anchorPattern = /^<!-- treeseed:(chapter|section) ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) -->$/;
export const readOutlineMarker = (text: string) => anchorPattern.exec(text);

export function bookMarkdownParser() {
  const parser = new MarkdownIt({ html: false, linkify: false });
  parser.block.ruler.before('html_block', 'book_outline_marker', (state, first, last, silent) => {
    if (state.blkIndent !== 0 || state.parentType === 'blockquote' || state.tShift[first] !== 0 || first + 1 >= last) return false;
    const line = state.src.slice(state.bMarks[first], state.eMarks[first]);
    const hint = readOutlineMarker(line);
    const following = state.src.slice(state.bMarks[first + 1], state.eMarks[first + 1]);
    if (!hint || !following.startsWith(hint[1] === 'chapter' ? '## ' : '### ')) return false;
    if (silent) return true;
    state.line = first + 1;
    const token = state.push('book_outline_marker', '', 0);
    token.hidden = true;
    token.content = line;
    token.map = [first, first + 1];
    return true;
  });
  parser.renderer.rules.book_outline_marker = () => '';
  return parser;
}
