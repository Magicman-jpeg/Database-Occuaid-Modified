/* Runtime mode. "store" keeps all data in this browser (static hosting).
   "api" sends requests to the PHP backend instead (php -S localhost:8000 php/router.php, which serves its own config.js).
   env: 'demo' declares this a demo site, which enables the admin-only Reset Demo Data action. Any other value disables it. */
window.OCCUAID_CONFIG = { mode: 'store', env: 'demo' };
