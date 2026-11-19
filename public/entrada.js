// Página em HTTP comum: se este aparelho já confia no certificado, vai direto para o
// HTTPS; senão, mostra como instalar.
(function () {
  var seguro = 'https://' + location.host;
  document.getElementById('abrir').href = seguro + '/';
  var ua = navigator.userAgent;
  var id = /iPhone|iPad|Macintosh.*Mobile/.test(ua) ? 'passos-iphone' : /Android/.test(ua) ? 'passos-android' : 'passos-pc';
  document.getElementById(id).open = true;

  var mostrar = function () {
    document.getElementById('checando').hidden = true;
    document.getElementById('instalar').hidden = false;
  };
  // /certificado sempre mostra as instruções (para instalar em outro aparelho, por exemplo).
  if (location.pathname === '/certificado') { mostrar(); return; }
  var tempo = setTimeout(mostrar, 4000);
  // Com o certificado instalado, este pedido passa; sem ele, o navegador recusa.
  fetch(seguro + '/api/ping', { mode: 'no-cors', cache: 'no-store' })
    .then(function () { clearTimeout(tempo); location.replace(seguro + '/'); })
    .catch(function () { clearTimeout(tempo); mostrar(); });
})();
