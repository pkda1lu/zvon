export function paintWinter(ctx, w, h, i, t, variant, pulse) {
 const {sin,cos,PI}=Math, tau=2*PI;
function circle(x,y,r,color){
 ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fillStyle=color;ctx.fill();
}
function draw(i,t){
 const hue=variant ? 305 + 22*sin(i) : 184 + 14*i;
 const small=w<510,r=Math.min(w*.295,h*.35),x=w*(small?.68:.776),y=h*(small?.29:.46);
 ctx.save();ctx.translate(x,y);
 const ink=(offset,light,alpha)=>'hsla('+(hue+offset)+',100%,'+light+'%,'+alpha+')';
 const glow=ctx.createRadialGradient(0,0,0,0,0,r*2.35);
 glow.addColorStop(0,ink(0,49,.55));glow.addColorStop(.58,ink(28,38,.22));glow.addColorStop(1,ink(0,10,0));
 circle(0,0,r*2.35,glow);
 ctx.globalCompositeOperation='lighter';
 for(let j=0;j<110;j++)circle((j*93.71+t*2)%w-x,(j*j*17.73)%h-y,.75,ink(20,88,.32+.15*sin(t+j)));
 ctx.scale(r,r);
 function curve(fn,color,size=1,steps=128){
  ctx.beginPath();
  for(let k=0;k<=steps;k++){const a=k*tau/steps;ctx.lineTo(...fn(a))}
  ctx.strokeStyle=color;ctx.lineWidth=size/r;ctx.stroke();
 }
 if(i===0){
  ctx.rotate(-.5+t*.08);
  for(let j=0;j<78;j++){
   const f=j/78,a0=f*tau+t*.55;
   curve(a=>{
    const d=.77+.23*cos(3*a+a0)+.11*sin(2*a-t)+pulse*.045;
    return [d*cos(a),d*sin(a)*.89+.31*sin(3*a+a0)];
   },ink(f*58,63,.15+.4*cos(a0*2)**16));
  }
 }else if(i===1){
  ctx.rotate(-.23);
  for(let j=-38;j<=38;j++){
   const a=j/38,amp=(1-a*a)*(.11+.55*sin(a*5+t)**2+.23*sin(j*3+t*2)**2+.18*pulse);
   ctx.lineCap='round';ctx.lineWidth=.016;ctx.strokeStyle=ink(j*.85,72,.88);
   ctx.beginPath();ctx.moveTo(a*1.24,-amp);ctx.lineTo(a*1.24,amp);ctx.stroke();
  }
 }else if(i===2){
  for(let j=0;j<13;j++){
   const f=((j/13+t*.075)%1);
   ctx.save();ctx.translate(.63*sin(j*8+f*3),1.55-3.1*f);ctx.rotate(.31*sin(t+j));
   const scale=.38+.66*sin(f*PI);ctx.scale(scale,scale);
   ctx.globalAlpha=sin(f*PI)**2;ctx.beginPath();ctx.roundRect(-.42,-.22,.84,.44,.17);
   ctx.fillStyle=ink(j*4,50,.28);ctx.fill();ctx.strokeStyle=ink(22,80,.72);ctx.lineWidth=.009;ctx.stroke();
   for(let k=-1;k<=1;k++)circle(k*.16,.032*sin(t*PI*2+k),.038,ink(0,92,.88));
   ctx.restore();
  }
 }else if(i===3){
  for(let j=0;j<60;j++){
   const a=j*tau/60;ctx.rotate(tau/60);
   ctx.fillStyle=ink(j*.4,86,j%5?.4:.96);ctx.fillRect(-.006,-.91,.012,j%5?.045:.115);
  }
  ctx.globalCompositeOperation='source-over';circle(0,0,.68,'#cad7ff');circle(.21,-.13,.636,'#151345');
  ctx.globalCompositeOperation='lighter';
  for(let j=0;j<5;j++){const a=t*.22+j*.044;circle(.98*cos(a),.98*sin(a),.024-j*.004,ink(0,85,1-j*.16))}
 }else if(i===4){
  ctx.rotate(-.45);circle(0,0,.26+.035*pulse,ink(0,75,.9));
  for(let j=0;j<6;j++){
   ctx.rotate(.35);const a=t*(.48+j*.07)+j;
   curve(v=>[1.13*cos(v),(.22+j*.065)*sin(v)],ink(j*8,72,.51),1.35);
   circle(1.13*cos(a),(.22+j*.065)*sin(a),.037+.006*j,ink(30,90,1));
  }
 }else if(i===5){
  for(let side of [-1,1]){
   ctx.save();ctx.translate(side*(.42+.1*cos(t)),side*.17*sin(t));ctx.rotate(side*.52);
   for(let j=0;j<44;j++){
    const d=.47+j*.006+.05*pulse;
    curve(a=>[d*cos(a),d*sin(a)+.11*cos(3*a+j*.07+t*side)],ink(side*46,64,.28),1,76);
   }ctx.restore();
  }
 }else if(i===7){
  ctx.rotate(-.16);
  for(let n=0;n<12;n++){
   const size=.32+((n/12+t*.07)%1)*.84;
   ctx.strokeStyle=ink(n*4,68,.55);
   ctx.lineWidth=.009;
   ctx.beginPath();
   ctx.roundRect(-size,-size*.58,size*2,size*1.16,.22);
   ctx.stroke();
  }
  ctx.fillStyle=ink(22,87,1);
  ctx.fillRect(-.57,-.045,.36,.09);
  ctx.fillRect(-.435,-.18,.09,.36);
  circle(.36,.09,.075+pulse*.03,ink(28,78,1));
  circle(.55,-.1,.075,ink(0,82,1));
 }else if(i===8){
  for(let j=0;j<9;j++){
   const a=t*.3+j*tau/9;
   ctx.save();
   ctx.translate(.79*cos(a),.79*sin(a));
   ctx.rotate(a*.5);
   ctx.beginPath();
   ctx.roundRect(-.18,-.18,.36,.36,.08);
   ctx.fillStyle=ink(j*7,60,.38);
   ctx.fill();
   ctx.lineWidth=.01;
   ctx.strokeStyle=ink(j*7,84,.8);
   ctx.stroke();
   ctx.restore();
  }
 }else{
  for(let j=0;j<180;j++){
   const a=j*2.4+t*.04,d=.18+((j*.613+t*.13)%1)**2*1.42;
   ctx.save();ctx.rotate(a);ctx.fillStyle=ink(j%82,79,.36+.5*sin(j)**2);
   ctx.fillRect(d,0,d*.095,.007);ctx.restore();
  }
  ctx.rotate(-.13);ctx.scale(.01,.01);ctx.font='italic 900 115px Arial';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillStyle=ink(5,87,.9);ctx.fillText('Z',0,0);
 }
 ctx.restore();
}
 ctx.fillStyle="#040817";ctx.fillRect(0,0,w,h);
 // A curtain of light over the snowy horizon, or short bursts on each beat.
 ctx.save();
 ctx.globalCompositeOperation='screen';
 for(let column=0;column<140;column++){
  const u=column/140;
  const y=h*(.26+.09*sin(u*7+t*.25)+.045*cos(u*18-t*.35));
  const curtain=ctx.createLinearGradient(0,0,0,y);
  curtain.addColorStop(0,'transparent');
  curtain.addColorStop(.85,variant?'#a23df7':'#29e9cc');
  curtain.addColorStop(1,'transparent');
  ctx.globalAlpha=(variant?.13+pulse*.26:.19)*(.65+.35*sin(column*2+t*.45));
  ctx.fillStyle=curtain;
  ctx.fillRect(u*w,0,w/140+1,y);
 }
 ctx.restore();
 draw(i,t);
 for(let layer=0;layer<2;layer++){
  for(let tree=0;tree<40;tree++){
   const x=(tree*0.027-.02)*w;
   const base=h*(.93+.05*layer+.023*sin(tree*.41));
   const size=h*(.045+.08*(1+sin(tree*7.31+layer))*.5);
   for(let tier=0;tier<3;tier++){
    const tip=base-size*(1-tier*.24);
    const half=size*(.17+tier*.065);
    ctx.fillStyle=layer?'#060d20':'#162342';
    ctx.beginPath();
    ctx.moveTo(x,tip);
    ctx.lineTo(x-half,tip+size*.54);
    ctx.lineTo(x+half,tip+size*.54);
    ctx.fill();
   }
  }
 }
 ctx.save();
 ctx.globalCompositeOperation="screen";
 for(let j=0;j<115;j++){
 const z=.2+(j%13)/13;
 const px=(j*91.42+sin(t*.38+j)*z*22+w)%w;
 const py=(j*j*17.82+t*(variant?19:10)*z)%h;
 circle(px,py,z*1.6,"rgba(218,245,255,"+(.2+z*.37)+")");
 }
 ctx.restore();
}
