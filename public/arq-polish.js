// Arqade portal UI polish (2026-12-17). Load from index.html with: <script src="/arq-polish.js"></script>
// No !important anywhere, so Settings appearance (background / accent / glass / light mode) still wins.
(function () {
  try {
    var css = [
      'html{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;scroll-behavior:smooth}',
      'button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:3px solid #ffe37e;outline-offset:3px}',
      'header{border-image:linear-gradient(90deg,#f5c542,#ffe37e 50%,#f5c542) 1;border-bottom-width:3px}',
      '#header-signin{padding:8px 16px;border-radius:999px;border:1px solid rgba(245,197,66,.45);background:rgba(245,197,66,.08);transition:background .15s ease,border-color .15s ease,transform .15s ease}',
      '#header-signin:hover{text-decoration:none;background:rgba(245,197,66,.18);border-color:#f5c542;transform:translateY(-1px)}',
      '.section-title{border-left:0;padding-left:14px;position:relative}',
      '.section-title::before{content:"";position:absolute;left:0;top:3px;bottom:3px;width:4px;border-radius:4px;background:linear-gradient(180deg,#ffe37e,#f5c542 60%,#c98f12);box-shadow:0 0 12px rgba(245,197,66,.45)}',
      '.grid{gap:22px}',
      '.card{border-radius:18px;border-color:rgba(120,120,190,.28);background:linear-gradient(180deg,#25253f,#1a1a2c)}',
      '.card .art svg,.card .art img{transition:transform .45s ease}',
      '.card:hover .art svg,.card:hover .art img{transform:scale(1.06)}',
      '.card p{opacity:.82}',
      '.play{transition:transform .15s ease,box-shadow .15s ease,background .15s ease;border-radius:12px;letter-spacing:.3px}',
      '.card:hover .play{transform:translateY(-1px);box-shadow:0 6px 16px rgba(245,197,66,.28),inset 0 1px 0 rgba(255,255,255,.5)}',
      '@keyframes arqRise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}',
      '.grid>.card{animation:arqRise .5s ease both}',
      '.grid>.card:nth-child(2){animation-delay:.05s}.grid>.card:nth-child(3){animation-delay:.1s}',
      '.grid>.card:nth-child(4){animation-delay:.15s}.grid>.card:nth-child(5){animation-delay:.2s}',
      '.grid>.card:nth-child(6){animation-delay:.25s}.grid>.card:nth-child(n+7){animation-delay:.3s}',
      '@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.grid>.card{animation:none}.card,.card .art svg,.card .art img,.play{transition:none}}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'arq-polish';
    st.textContent = css;
    document.head.appendChild(st);
  } catch (e) {}
})();
