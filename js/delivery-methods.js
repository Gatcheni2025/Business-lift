// National shipping is restricted to The Courier Guy. No fixed carrier tariffs.
export const methods=[
  {code:"courier_guy",mode:"courier",name:"The Courier Guy — live rates",provider:"The Courier Guy",guide:null,detail:"National delivery requires a live parcel and destination quotation. National checkout is not yet available."},
  {code:"own_driver",mode:"own_driver",name:"Local delivery",provider:"Own driver",guide:37,detail:"Local delivery costs R37 within the eligible service area."},
  {code:"pickup",mode:"pickup",name:"Customer collects from my business",provider:"Customer pickup",guide:0,detail:"Free collection at your verified business address."},
  {code:"digital",mode:"digital",name:"Digital product or service",provider:"Digital / service",guide:0,detail:"No physical delivery is required."}
];
export const methodByCode=code=>methods.find(method=>method.code===code)||methods.find(method=>method.code==="pickup");
export function methodFromSaved(data={}){
  return methods.find(method=>method.code===data.serviceCode)||
    methods.find(method=>method.mode===data.fulfilmentMode)||methodByCode("pickup");
}
