/* Runtime mode. "store" keeps all data in this browser (static hosting).
   "api" sends requests to the PHP backend instead (php -S localhost:8000 php/router.php, which serves its own config.js). */
window.OCCUAID_CONFIG = { mode: 'store' };
