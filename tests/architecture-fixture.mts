export function architectureFixture(path:string,other:string) {
  const base = {version:'bflog/1',skipped:['skip.rb']};
  const place = {path,line:1}, link = {...place,to:other,typesOnly:false};
  const name = 'a<"b', methods = Array.from({length:8},(_,i)=>({name:name+i,line:1}));
  return {
    deps:{...base,links:[link,{...link,to:'outside.rb'},{...link,to:'skip.rb'}],against:[{from:'app',to:'lib',otherWay:30,byRules:false,links:[link]}],
      hubs:[{path,usedBy:99,uses:4}],knots:[{files:[path,other],circle:[link,{path:other,line:1,to:path,typesOnly:false}],without:{path,largestLeft:1}}]},
    purity:{...base,functions:[path,'outside.rb','skip.rb'].map(path=>({path,name,line:1,decisions:3,effects:2,guess:'outside',worst:'outside',why:'save, line 1'})),
      mixed:[0],modules:[{path,name,functions:5,guess:20,worst:60}]},
    paths:{...base,objects:[{object:'order.shop',language:'Ruby',files:7,things:[{name:'owner',places:8}],locations:[place]}],
      shortcuts:[{...place,spelledOut:'order.shop.owner',shortcut:'order.owner',locations:[place]}]},
    cohesion:{...base,units:[{...place,name,methods:8,kind:'class',parts:[methods.slice(0,4),methods.slice(4)]}]},
  };
}
