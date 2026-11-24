// The colours canvases draw on the paper (a selection, the brush, Find's matches, the page-number
// previews). Paper is white in both appearances, so these are the same in both (as the edit boxes'
// outlines and the guides are); the interface's own colours are tokens.css.
export const PAPER = {
  selTint: 'rgba(11,111,125,0.09)',
  ant: '#000', antGap: '#fff', // the marching ants and the outline being drawn
  brush: 'rgba(255,70,70,0.45)',
  mark: 'rgba(255,45,45,0.8)', // the ink one click of Whole mark takes
  brushRing: '#fff', brushRing2: '#000',
  found: 'rgba(255, 205, 0, 0.4)',
  foundCur: 'rgba(255, 150, 30, 0.42)', foundCurLine: '#c96a00', // (the letters under it: 6.6 to 1)
  stamp: 'rgba(11,111,125,.9)', // a header or footer about to be placed
  blocked: 'rgba(220,40,40,.95)', // one that won't be
  erase: 'rgba(255,196,0,.35)', eraseLine: 'rgba(230,120,0,.95)', // a page number to be removed
  keep: 'rgba(120,120,120,.12)', keepLine: 'rgba(120,120,120,.8)', // one left as it is
};
