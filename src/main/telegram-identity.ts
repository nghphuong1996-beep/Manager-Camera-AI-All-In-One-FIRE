export function shouldResetTelegramPairing(oldBotId:string|undefined,newBotId:string,authorizedChats:number){
 return authorizedChats>0&&(!oldBotId||oldBotId!==newBotId);
}
