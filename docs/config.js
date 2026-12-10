/* Runtime mode.
   "store" (default) keeps all data in this browser. On a host that runs the shared function (Vercel with shared storage configured),
   the app detects it at start (GET api/health reports shared:true) and switches to shared mode on its own: data is then common to every device.
   "api" sends requests to the PHP backend instead (php -S localhost:8000 php/router.php, which serves its own config.js).
   env: 'demo' declares this a demo site, which enables the admin-only Reset Demo Data action. Any other value disables it. */
window.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
