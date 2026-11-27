const base=require('@playwright/test');

/**
 * Point d'entrée commun des tests d'interface : à importer à la place de « @playwright/test ».
 *
 * L'interface relit l'état en boucle. Quand un test intercepte une réponse avec
 * « route.fetch() », une relecture encore en vol au moment où la page se ferme échoue
 * avec « Response has been disposed » et fait échouer le test au hasard.
 * Les interceptions sont donc retirées à la fin de chaque test, en ignorant seulement
 * ces relectures abandonnées. Les erreurs survenues pendant le test restent signalées.
 */
async function retirerInterceptions(cible){
 await cible.unrouteAll({behavior:'ignoreErrors'});
}

/** Adresse du serveur de démonstration propre au worker (voir playwright.config.cjs). */
function adresseDemo(testInfo){
 return 'http://127.0.0.1:'+(Number(process.env.UI_PORT||8765)+testInfo.parallelIndex);
}

const test=base.test.extend({
 baseURL:async({},use,testInfo)=>{await use(adresseDemo(testInfo));},
 page:async({page},use)=>{
  await use(page);
  await retirerInterceptions(page);
  await retirerInterceptions(page.context());
 },
});

module.exports={test,expect:base.expect,retirerInterceptions};
