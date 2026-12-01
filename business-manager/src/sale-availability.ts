export function canSubmitSale(online:boolean,items:number,busy:boolean) {
  return online && items>0 && !busy
}
