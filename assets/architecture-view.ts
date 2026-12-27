type Architecture = NonNullable<AuditReport['architecture']>;
type ArchitectureHelpers = {escape:Escape; fileLink:(path:string)=>string; sourceButton:SourceButton; intro:(title:string,subtitle:string,label:string)=>string};
type ArchitectureUnit = NonNullable<NonNullable<Architecture['cohesion']>['data']>[number];

function preview(items:string[],limit:number,separator = ', ') {
  const rest = items.slice(limit);
  return items.slice(0,limit).join(separator)+(rest.length?
    '<details><summary>'+rest.length+' more</summary>'+rest.join(separator)+'</details>':'');
}

function separateCount(unit:ArchitectureUnit) {
  return unit.parts.reduce((n,set)=>n+set.length,0);
}

function methodSets(unit:ArchitectureUnit,button:SourceButton,guess=false) {
  const sets = guess?unit.groups!:unit.parts;
  const alone = unit.methods-unit.together-separateCount(unit);
  const summary = guess?'':unit.together+' of '+unit.methods+' belong together, '+alone+' stand alone';
  return summary+preview(sets.map(set=>'<div><strong>'+set.length+'</strong> '+
    preview(set.map(({name,line})=>button(unit.path,{label:name,line,shortcut:false})),5)+'</div>'),5,'');
}

function fileArchitecture(a:Architecture|undefined,path:string,{sourceButton:button,escape,fileLink}:ArchitectureHelpers) {
  if (!a) return '';
  const lines:string[] = [];
  const add = (title:string,items:string[])=>{ if (items.length) lines.push('<div><strong>'+title+'</strong> '+preview(items,10)+'</div>'); };
  const d = a.deps?.data;
  if (d) {
    const i = d.paths.indexOf(path);
    const uses = new Map<number,number>(), usedBy = new Map<number,number>();
    for (const [from,line,to] of d.links) {
      if (from===i && !uses.has(to)) uses.set(to,line);
      if (to===i && !usedBy.has(from)) usedBy.set(from,line);
    }
    const total = (n:number)=>n+(n===1?' file':' files')+' in this audit';
    add('Uses '+total(uses.size),Array.from(uses,([to,line])=>fileLink(d.paths[to])+' ('+button(path,{line,label:'line '+line,shortcut:false})+')'));
    add('Used by '+total(usedBy.size),Array.from(usedBy,([from,line])=>button(d.paths[from],{line})));
    for (const knot of d.knots) if (knot.files.includes(path)) add('Knot of '+knot.size+' files',['<a href="#architecture">Architecture</a>']);
  }
  const counts = a.purity?.data?.counts[path];
  if (counts) {
    const levels = {pure:['only calculates','only calculate'],reads:['reads state','read state'],own:['changes its object','change their objects'],
      others:['changes other objects','change other objects'],outside:['reaches outside','reach outside']};
    add('Functions by best guess',Object.entries(levels).flatMap(([key,words])=>counts[key]?[counts[key]+' '+words[counts[key]===1?0:1]]:[]));
  }
  add('Reaches through',a.paths?.data?.objects.flatMap(o=>o.locations.filter(l=>l.path===path).map(l=>button(path,{line:l.line,label:o.object+':'+l.line,shortcut:false})))??[]);
  for (const u of a.cohesion?.data??[]) if (u.path===path && u.parts.length) add(escape(u.name)+' '+button(path,{line:u.line}),[methodSets(u,button)]);
  add('Unmeasured',Object.entries(a).filter(([,v])=>v?.skipped?.includes(path)).map(([key])=>escape(key)));
  return lines.length?'<section id="file-section-architecture"><h2>Architecture</h2>'+lines.join('')+'</section>':'';
}

function renderArchitecture(main:HTMLElement,a:Architecture,{escape,sourceButton:button,intro,fileLink}:ArchitectureHelpers) {
  const grids:GridSpec[] = [];
  type Cell = string|number|readonly [string,string|number];
  const table = (title:string,labels:string[],data:Cell[][],limit=20,textOnly=false)=>{
    const all = data.map(row=>({cells:row.map(c=>typeof c==='object'?c[0]:escape(c)),sort:row.map(c=>typeof c==='object'?c[1]:c),text:''}));
    const shared = labels.map((_,i)=>i>0 && all.length>1 && all.every(r=>r.cells[i]===all[0].cells[i]));
    const note = labels.flatMap((label,i)=>shared[i] && all[0].cells[i]?[label+' '+all[0].cells[i]]:[]).join(' · ');
    const keep = (_:unknown,i:number)=>!shared[i];
    const rows = all.map(r=>({...r,cells:r.cells.filter(keep),sort:r.sort.filter(keep)}));
    const columns = labels.filter(keep).map((label,i)=>({label,numeric:!textOnly && typeof rows[0]?.sort[i]==='number',wide:textOnly || typeof rows[0]?.sort[i]==='string'}));
    const spec = {limit,columns,rows,note,none:'None in the audited files.',label:title};
    grids.push(spec);
    return '<h3 class="pad">'+title+'</h3><div data-architecture-grid>'+checkGrid({spec,sort:null,filter:'',escape})+'</div>';
  };
  const place = (p:{path:string;line?:number}):Cell=>[p.line?button(p.path,{line:p.line}):fileLink(p.path),p.path];
  const section = (key:keyof Architecture,title:string,description:string,body:string,limit:string)=>{
    const part = a[key];
    const message = part?.status==='failed'?'Measurement failed. Check bflog-'+key+' in Run evidence.':
      'Unmeasured. Install bflog on PATH and run a fresh audit on Ruby, JavaScript or TypeScript source.';
    return '<section class="card"><div class="pad"><h2>'+title+'</h2><p>'+description+'</p></div>'+
      (part?.status==='measured'?body+(part.skipped.length?'<p class="pad">Skipped '+part.skipped.map(path=>fileLink(path)).join(', ')+'</p>':''):'<p class="pad">'+message+'</p>')+
      '<p class="pad sub">'+limit+'</p></section>';
  };
  const d = a.deps?.data, p = a.purity?.data, o = a.paths?.data, units = a.cohesion?.data;
  const dependencies = d?
    table('Links against the usual direction',['From','Uses','This way','Other way'],d.against.map(l=>[place(l),place({path:l.to}),l.count,l.otherWay]))+
    table('Knots',['Example circle','Files','Removal leaving the smallest knot'],d.knots.map(k=>[
      [k.circle.length?[...k.circle.map(l=>button(l.path,{line:l.line})),fileLink(k.circle[0].path)].join(' → '):'Circle extends beyond audit',k.circle[0]?.path??''],k.size,
      k.size===2?'':k.without?[fileLink(k.without.path)+(k.without.largestLeft===1?' (comes apart)':' (largest left '+k.without.largestLeft+')'),k.without.path]:'Outside audit']))+
    table('Hubs',['File','Used by','Uses'],d.hubs.map(h=>[place(h),h.usedBy,h.uses])):'';
  const modules = p?.modules.toSorted((a,b)=>a.guess-b.guess || a.worst-b.worst || b.functions-a.functions)??[];
  const end = (title:string,list:typeof modules)=>table(title,['Class or file','Functions','Best guess','At worst'],list.map(m=>[
    [escape(m.name)+' '+fileLink(m.path),m.name||m.path],m.functions,[m.guess+'%',m.guess],[m.worst+'%',m.worst]]),10);
  const purity = p?'<p class="pad">Share of code that changes something in classes and files with at least five functions. At worst, every unidentified call reaches outside.</p>'+
    end('Changes the least',modules.slice(0,Math.ceil(modules.length/2)))+end('Changes the most',modules.slice(Math.ceil(modules.length/2)).sort((a,b)=>b.guess-a.guess || b.worst-a.worst || b.functions-a.functions))+
    table('Decisions mixed with changes',['Function','Decisions','Effects','Best guess','At worst','Evidence'],p.mixed.map(f=>[
      [button(f.path,{line:f.line,label:f.name,shortcut:false})+' '+button(f.path,{line:f.line}),f.name],f.decisions,f.effects,f.guess,f.worst,
      [button(f.path,{line:Number(/line (\d+)/.exec(f.why)?.[1]??f.line),label:f.why,shortcut:false}),f.why]])):'';
  const paths = o?table('Objects reached through by five or more files',['Object','Files','Names behind it','Example'],o.objects.filter(x=>x.files>=5).map(x=>[
    x.object,x.files,[preview(x.names.map(escape),8),x.names.join(', ')],place(x.locations[0])]))+
    table('Places that pass by a Ruby shortcut',['Place','Full path','Shortcut'],o.shortcuts.flatMap(s=>s.locations.map(l=>[place(l),s.spelledOut,[button(s.path,{line:s.line,label:s.shortcut}),s.shortcut] as Cell]))):'';
  const separate = units?.filter(u=>u.methods>=8 && u.parts.length)??[];
  const parts = (title:string,list:ArchitectureUnit[],guess=false)=>table(title,['Source',guess?'Groups (guess)':'Separate parts'],list.map(u=>[
    [escape(u.name)+' '+button(u.path,{line:u.line}),u.path],[methodSets(u,button,guess),guess?u.groups!.length:separateCount(u)]]),20,true);
  const cohesion = units?parts('Classes',separate.filter(u=>u.kind==='class'))+
    parts('Files and Ruby classes that need no object',separate.filter(u=>u.kind!=='class'))+
    parts('Possible groups (a guess)',units.filter(u=>u.groups?.length),true):'';
  main.innerHTML = stack(intro('Architecture','These measurements describe structure. They do not predict bugs.','bflog')+
    section('deps','How files depend on each other','Imports, Ruby constants and associations link files, with counts across the whole repository.',dependencies,'The usual direction cannot tell you which way a link should go.')+
    section('purity','How pure the code is','Functions range from only calculating to reading state, changing their own object, changing others or reaching outside.',purity,'Neither estimate can reliably follow changes through a shallow copy.')+
    section('paths','Objects that code reaches through','Chained reads reveal which names callers use behind an object, counting files and names across the whole repository.',paths,'Names cannot establish types, and a shortcut may handle nil differently.')+
    section('cohesion','Whether methods belong together','Calls and shared fields connect methods into parts, with separate parts listed by size.',cohesion,'Separate parts cannot tell you whether to split a class.'));
  main.querySelectorAll<HTMLElement>('[data-architecture-grid]').forEach((grid,i)=>{
    let sort:CheckSort|null = null, expanded = false;
    grid.onclick = event=>{
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-check-sort],[data-check-all]');
      if (!target) return;
      event.stopPropagation();
      const column = Number(target.dataset.checkSort);
      if (target.hasAttribute('data-check-all')) expanded = true;
      else sort = {column,descending:sort?.column===column?!sort.descending:!!grids[i].columns[column].numeric};
      grid.innerHTML = checkGrid({spec:grids[i],sort,filter:'',expanded,escape});
      grid.querySelector<HTMLElement>('[data-check-sort="'+(sort?.column??0)+'"]')?.focus({preventScroll:true});
    };
  });
}
