// REFERENCE ONLY: how the prototype wires hand_R.glb / hand_L.glb to a finger-IK solver (three.js r128, plain JS).
// Not tested in a real browser. Port the ideas to react-three-fiber; do not copy blindly.
// Facts about the model:
//  - Units are metres. 1 white piano key is about 0.0235 m, so the prototype scales the hand by 1/0.0235.
//  - Scene: HandBasis (rotated -90 deg about X) > Wrist > 5 fingers (Thumb, Index, Middle, Ring, Pinky), each with _1,_2,_3,_Tip.
//  - Bone local axes are Blender-style: Y runs along the finger, Z is up, X is across.
//    Curl = NEGATIVE rotation.x (about 0 to -1.4 knuckle, 0 to -1.75 middle joint, tip joint about 0.65x the middle).
//    Splay = rotation.z. All rest rotations are identity. The rest pose has a slight built-in splay.
//  - hand_L.glb is the mirror image. Each _Tip is an unweighted leaf bone.
// Assumed here: hand.evs = fingered notes [{t, d, ns:[midi], fs:[finger index 0..4], a}], P(midi) = key x position, KT/ZW = key/wrist z.

const GL=new THREE.GLTFLoader(),S=1/.0235,NM=['Thumb','Index','Middle','Ring','Pinky']; // model is in metres; 1 key = 2.35 cm
const OM=new THREE.MeshBasicMaterial({color:0x4a2c20,side:THREE.BackSide,skinning:true});
OM.onBeforeCompile=sh=>{sh.uniforms.uW={value:.0022};sh.vertexShader='uniform float uW;\n'+sh.vertexShader.replace('#include <project_vertex>','transformed+=normalize(objectNormal)*uW;\n#include <project_vertex>')};
OM.customProgramCacheKey=()=>'skin-outline';
// Wraps a loaded GLB into the rig shape the solver needs: {root, fin:[{j:[b1,b2,b3], tip, L, th0, yaw0, yr}]}
function attach(h,g){
  const grp=new THREE.Group();grp.scale.setScalar(S);grp.add(g.scene);scene.add(grp);h.root=grp;grp.updateMatrixWorld(true);const b={};
  g.scene.traverse(o=>{if(o.isBone)b[o.name]=o;
    if(o.isSkinnedMesh){o.material=new THREE.MeshToonMaterial({map:o.material.map,gradientMap:toon,skinning:true});
      o.castShadow=true;o.frustumCulled=false;
      const ol=new THREE.SkinnedMesh(o.geometry,OM);ol.bind(o.skeleton,o.bindMatrix);ol.frustumCulled=false;o.parent.add(ol)}});
  h.fin=NM.map(n=>{const j=[1,2,3].map(k=>b[n+'_'+k]),tip=b[n+'_Tip'];
    const v=new THREE.Vector3().add(j[1].position).add(j[2].position).add(tip.position); // rest direction knuckle->tip
    j[0].rotation.order='ZXY'; // bones use Blender axes: Y along finger, Z up, so yaw is rotation.z
    return{j,tip,root:grp,k:grp.worldToLocal(j[0].getWorldPosition(new THREE.Vector3())),L:[j[1].position.length(),j[2].position.length(),tip.position.length()],th0:Math.atan2(-v.x,v.y),yaw0:0,yr:n=='Thumb'?.6:.3,x:0,p:0,init:0}});
}

// ---- analytical finger IK: knuckle yaw (clamped) + planar 2-bone solve (law of cosines).
// Fingers point -Z and curl down with negative rotation.x. The DIP is coupled to the PIP (0.65x),
// so the effective second bone length is refined a few times. Joints never twist or hyperextend.
const TG=new THREE.Vector3(),LT=new THREE.Vector3();
function ik(f,target,root){
  const m=f.j[0],l1=f.L[0],l2a=f.L[1],l3=f.L[2];
  LT.copy(target);f.root.worldToLocal(LT).sub(f.k); // knuckle-relative, in palm space (fingers -Z, up +Y) // target relative to the knuckle, in palm space
  const yaw=cl(Math.atan2(-LT.x,-LT.z)-f.th0,f.yaw0-f.yr,f.yaw0+f.yr),ya=yaw+f.th0; // th0 = built-in splay of the rest pose
  const r=Math.max(.01,-(LT.x*Math.sin(ya)+LT.z*Math.cos(ya))),y=LT.y,al=Math.atan2(y,r);
  let phi=.5,d=1,l2=l2a+l3;
  for(let n=0;n<3;n++){
    const c=Math.cos(.65*phi),s=Math.sin(.65*phi);
    l2=Math.hypot(l2a+l3*c,l3*s);const dl=Math.atan2(l3*s,l2a+l3*c);
    d=cl(Math.hypot(r,y),Math.abs(l1-l2)*1.05,(l1+l2)*.995);
    const psi=Math.acos(cl((d*d-l1*l1-l2*l2)/(2*l1*l2),-1,1));
    phi=cl(psi-dl,.08,1.75);
  }
  const off=Math.acos(cl((d*d+l1*l1-l2*l2)/(2*l1*d),-1,1));
  m.rotation.z=yaw;m.rotation.x=cl(al+off,-1.4,.3); // + bends up, - curls down
  f.j[1].rotation.x=-phi;f.j[2].rotation.x=-.65*phi;
}


function step(h,T,dt){
  if(!h.root)return;
  let cur=null;for(const e of h.evs){if(e.t<=T+LEAD)cur=e;else break}
  const vx=((cur?cur.a:h.x-2*h.dir)+2*h.dir)-h.x;h.x+=vx*(1-Math.exp(-dt*10));
  h.root.position.set(h.x,1,ZW);
  h.root.rotation.y+=(cl(-vx*.02,-.1,.1)-h.root.rotation.y)*(1-Math.exp(-dt*8)); // lean into the move
  h.root.rotation.z+=(cl(-vx*.02,-.14,.14)-h.root.rotation.z)*(1-Math.exp(-dt*8)); // wrist roll
  h.root.updateMatrixWorld(true);
  h.fin.forEach((f,i)=>{
    let use=null;for(const e of h.evs){if(e.t>T+LEAD)break;const k=e.fs.indexOf(i);if(k>=0)use={e,m:e.ns[k]}}
    let tx=h.x+h.dir*(i-2),pr=0,reach=0;
    if(use){const rel_=use.e.t+use.e.d*.92;
      if(T<use.e.t+use.e.d*.92+.2){tx=P(use.m);reach=1}
      if(T>=use.e.t&&T<rel_)pr=1}
    if(!f.init){f.x=tx;f.init=1}
    f.x+=(tx-f.x)*(1-Math.exp(-dt*18));f.p+=(pr-f.p)*(1-Math.exp(-dt*(pr>f.p?40:14)));
    TG.set(f.x,(reach?(T<use.e.t?1.1:.7):1.2)*(1-f.p)+.35*f.p,reach?KT+(isB(use.m)?2.9:4):ZW-6.6); // lifts before the strike
    ik(f,TG,h.root)});
}

