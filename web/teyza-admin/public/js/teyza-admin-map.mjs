import {createPremiumCoverage} from './teyza-premium-coverage.mjs';

export function createAdminMap({api,report}){
 const panel=document.createElement('section');
 panel.className='panel coverage-dashboard';
 const premium=createPremiumCoverage({
  api,report,
  openAgents:()=>document.querySelector('[data-admin-view="field"]')?.click(),
  openShops:()=>document.querySelector('[data-admin-view="sellers"]')?.click()
 });
 panel.append(premium.panel);
 return {panel,activate:premium.activate,clear:premium.clear};
}
