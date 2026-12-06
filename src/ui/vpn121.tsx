import {useCallback,useEffect,useState} from 'react';
import {ExternalLink,Network,Plus,RefreshCw,Route,Shield} from 'lucide-react';
import {call,type VpnMethod} from './types';
import {LocationsPanel,type Locations} from './locations120';
import type {Notify} from './live';
import {ImouPanel} from './imou122';

type Tcp='open'|'closed'|'timeout';
type Probe={port:number;tcp:Tcp;ms:number};
type Adapter={name:string;ipv4:string[]};
type Peer={name:string;addresses:string[];online:boolean;path:string;primaryRoutes:string[]};
type Vpn={adapters:Adapter[];installed:boolean;service:string;backend:string;online:boolean;addresses:string[];peers:Peer[]};
type Diagnosis={ip:string;port:number;tcp:Tcp;route:{interfaceName:string;gateway?:string;index?:number;vpnHint:boolean}|null;
 rtsp:Probe;onvif?:Probe;local:string[];remoteCidr:string;intersect:string[];targetInRemote:boolean|null};
const tcpLabel={open:'TCP mở',closed:'TCP bị từ chối',timeout:'Hết thời gian chờ'};
const tailState:Record<string,string>={Running:'Đã đăng nhập · đang chạy',NeedsLogin:'Cần đăng nhập Tailscale',NeedsMachineAuth:'Máy chờ cấp quyền',Stopped:'Đã dừng',Starting:'Đang khởi động',NoState:'Chưa cấu hình',Unknown:'Chưa đọc được phiên'};
const serviceState:Record<string,string>={running:'Đang chạy',stopped:'Đã dừng',starting:'Đang chuyển trạng thái',unavailable:'Không tìm thấy hoặc chưa đọc được',unknown:'Chưa xác định'};
const paths:Record<string,string>={direct:'P2P trực tiếp',relay:'Qua relay',unknown:'Chưa xác minh'};

export type RemoteCamera={ip:string;rtspPort:number;onvifPort?:number;site:string;method:VpnMethod};
const tailscale=[
 'Tailscale kết nối các thiết bị qua mạng riêng. Subnet Router đưa mạng LAN camera vào Tailnet.',
 'Chuẩn bị quyền quản trị Tailnet, kết nối Internet và một thiết bị trung gian tương thích.',
 'Đặt router hoặc máy trung gian tại nơi có camera, bật ổn định và cho máy nhìn thấy IP LAN của camera.',
 'Xác nhận IP camera hoặc NVR bằng ứng dụng hãng hay danh sách DHCP của router.',
 'Ghi dải LAN hai nơi. Ví dụ nhà chính 192.168.1.0/24 và nhà camera 192.168.50.0/24.',
 'Tải Tailscale từ trang chính thức đúng hệ điều hành.',
 'Cài trên thiết bị trung gian theo hướng dẫn Windows, Linux hoặc router của hãng.',
 'Đăng nhập Tailnet trên thiết bị trung gian và xác nhận máy thuộc đúng mạng.',
 'Theo hướng dẫn Subnet Router cho hệ điều hành đang chạy. Linux cần bật IP forwarding.',
 'Quảng bá đúng dải LAN từ xa, ví dụ 192.168.50.0/24, từ thiết bị trung gian.',
 'Quản trị viên mở Machines, chọn thiết bị, Edit route settings và phê duyệt dải LAN.',
 'Kiểm tra chính sách Tailnet cấp cho máy FIRE các cổng camera cần dùng.',
 'Cài Tailscale Windows trên máy chạy FIRE.',
 'Đăng nhập cùng Tailnet hoặc Tailnet mà quản trị viên đã cấp quyền.',
 'Kiểm tra thiết bị trung gian Online và dải LAN xuất hiện. Kiểm tra tuyến thực tế trên máy Windows.',
 'Thử TCP từ máy FIRE đến IP camera và cổng RTSP, ví dụ 192.168.50.20 và 554.',
 'Mở mục MCP & VPN Camera từ xa trong FIRE.',
 'Nhập IP LAN camera hoặc NVR, ví dụ 192.168.50.20, cùng cổng thiết bị.',
 'Kiểm tra tuyến, RTSP và ONVIF rồi mở trình thêm thiết bị.',
 'Nhập mật khẩu LAN của camera và kiểm tra có khung hình trước khi xác nhận sử dụng.',
 'Trong Xem trực tiếp, thử xem, ghi hình, AI offline và Telegram nếu đã cấu hình.',
 'Khi mất kết nối, kiểm tra máy trung gian, phê duyệt tuyến, trùng subnet và kiểm tra lại TCP.'
];
const wireguard=[
 'WireGuard là đường hầm VPN giữa các peer. Dùng khi bạn quản lý cả hai đầu kết nối hoặc đã có router hỗ trợ.',
 'Bố trí router hoặc máy chủ tại nơi có camera. Ít nhất một đầu cần endpoint mà peer còn lại truy cập được theo cấu hình của quản trị viên.',
 'Cài WireGuard từ trang chính thức. Tạo một cặp khóa mỗi peer trên chính thiết bị đó rồi trao đổi Public Key.',
 'Tạo tunnel bằng cấu hình thật do quản trị viên cấp. Giữ Private Key trong ứng dụng WireGuard tại thiết bị.',
 'Đặt IP tunnel riêng. AllowedIPs phía máy FIRE cần bao gồm dải LAN camera mà bạn được phép truy cập.',
 'Định tuyến từ VPN vào LAN camera. Kiểm tra IP forwarding, đường trả lời hoặc NAT và firewall giới hạn ở mạng riêng.',
 'Bật tunnel. Xem thời gian handshake và bộ đếm truyền nhận trong WireGuard, sau đó kiểm tra tuyến Windows.',
 'Nhập IP LAN đích và cổng RTSP/ONVIF trong FIRE. Thêm camera hoặc NVR rồi xác minh khung hình.',
 'Nếu mất kết nối, kiểm tra endpoint, handshake mới, AllowedIPs bị trùng và đường trả lời trước khi thử lại.',
 'Rà soát quyền theo từng peer, thu hồi khóa đã lộ và giữ cổng RTSP/ONVIF trong mạng riêng.'
];
const faq=[
 ['FIRE dùng tài khoản nào?','IMOU MCP dùng tài khoản Imou Life tại trình duyệt. Trình thêm camera và NVR dùng tài khoản thiết bị trên LAN.'],
 ['EZVIZ từ xa dùng thế nào?','Thiết lập VPN tới mạng có EZVIZ. Nhập IP LAN, bật dịch vụ LAN theo tài liệu model rồi dùng Verification Code hoặc mật khẩu thiết bị.'],
 ['Tại sao MCP có camera mà chưa phát video?','Dùng MCP để đồng bộ và đọc khả năng do hãng công bố. Để phát, thêm IP LAN qua VPN rồi ghép nếu serial và nguồn video xác minh được.'],
 ['Tại sao TCP mở nhưng chưa có hình?','Kiểm tra đúng mật khẩu, đường dẫn luồng, kênh, giao thức và codec. Trình thêm camera có kiểm tra video thực tế.'],
 ['Subnet trùng có cách nào xử lý?','Đổi dải một địa điểm hoặc nhờ quản trị viên cấu hình định tuyến thích hợp. Đọc interface và gateway Windows trước khi chẩn đoán.'],
 ['Có cần máy tính ở nhà đặt camera?','Cần một thiết bị trung gian luôn bật, có thể là router, NAS hoặc máy tính tương thích.'],
 ['Có cần mở cổng modem không?','Tailscale thường tự thiết lập kết nối trực tiếp hoặc chuyển tiếp qua relay. WireGuard độc lập có thể cần endpoint VPN do quản trị viên cấu hình. Giữ RTSP và ONVIF trong mạng riêng.'],
 ['Camera được người khác chia sẻ có dùng VPN được không?','Cần chủ sở hữu cho phép truy cập mạng LAN và cung cấp tài khoản thiết bị phù hợp. Quyền chia sẻ trong ứng dụng hãng phụ thuộc tài khoản đó.'],
 ['AI và Telegram có hoạt động qua VPN không?','Có thể dùng khi FIRE nhận được video ổn định, AI đã bật và Telegram có kết nối Internet cùng quyền gửi.'],
 ['Relay có làm tăng độ trễ không?','Tuyến relay có thể tăng độ trễ. Thử luồng phụ và kiểm tra thời gian TCP. Chỉ kết luận trực tiếp hoặc relay khi CLI báo peer đang hoạt động.'],
];
const targetLabels={tailscale:'Tailscale',wireguard:'WireGuard',router:'VPN trên router'};

export function VpnPanel({cameras,locations,updateLocations,notify,onAdd}:{cameras:{id:string;name:string}[];locations:Locations;
 updateLocations:(data:Locations)=>void;notify:Notify;onAdd:(input:RemoteCamera,nvr:boolean)=>void}){
 const [vpn,setVpn]=useState<Vpn>();
 const [target,setTarget]=useState({ip:'',port:'554',onvif:'80',cidr:'',site:'',method:'tailscale' as RemoteCamera['method']});
 const [busy,setBusy]=useState(false),[result,setResult]=useState<Diagnosis>(),[error,setError]=useState('');
 const refresh=useCallback(()=>void call<Vpn>('vpnStatus122').then(setVpn).catch(e=>notify(e.message)),[notify]);
 useEffect(refresh,[refresh]);
 const open=(page:string)=>void call('vpnOpen121',page).catch(e=>notify(e.message));
 const copy=(id:string)=>void call('vpnCopy122',id).then(()=>notify('Đã sao chép lệnh chẩn đoán chỉ đọc.')).catch(e=>notify(e.message));
 const field=<K extends keyof typeof target>(key:K,value:typeof target[K])=>{
  setTarget(old=>({...old,[key]:value}));
  if(key!=='site'&&key!=='method'){setResult(undefined);setError('');}
 };
 const test=async()=>{
  setBusy(true);setResult(undefined);setError('');
  try{setResult(await call<Diagnosis>('vpnTest122',target.ip,Number(target.port),target.onvif?Number(target.onvif):undefined,target.cidr));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 };
 const add=(nvr:boolean)=>result&&onAdd({ip:result.ip,rtspPort:result.port,onvifPort:result.onvif?.port,site:target.site,method:target.method},nvr);
 return <div className="vpn-page">
  <div className="page-head"><div><h1>MCP &amp; VPN Camera từ xa</h1><p>Đồng bộ thiết bị IMOU và kết nối video qua mạng riêng của bạn.</p></div>
   <button onClick={()=>open('windows')}><ExternalLink size={16}/> Mở VPN trong Windows</button>
  </div>
  <ImouPanel cameras={cameras} locations={locations} notify={notify}/>
  <div className="vpn-grid">
   <section className="section panel"><div className="section-head"><div className="section-heading"><Shield/><h2>EZVIZ</h2></div></div>
    <div className="prefs-body"><p>Kết nối từ xa qua VPN. Dùng IP LAN của camera hoặc đầu ghi và thông tin xác thực của thiết bị.</p>
     <button onClick={()=>open('ezviz')}>Nền tảng chính thức EZVIZ <ExternalLink size={14}/></button></div>
   </section>
   <section className="section panel"><div className="section-head"><div className="section-heading"><Network/><h2>WireGuard VPN</h2></div></div>
    <div className="prefs-body"><p>{vpn?.adapters.some(a=>/wireguard|wintun/i.test(a.name))?'Windows có giao diện phù hợp WireGuard/Wintun. Kiểm tra handshake trong ứng dụng WireGuard.':'Windows chưa cung cấp giao diện WireGuard/Wintun. Nếu router mở tunnel, kiểm tra tuyến tới IP camera.'}</p>
     <div className="actions"><button onClick={()=>open('wireguard')}>Tải WireGuard <ExternalLink size={14}/></button>
      <button onClick={()=>open('wgGuide')}>Hướng dẫn chính thức <ExternalLink size={14}/></button></div>
    </div>
   </section>
  </div>
  <section className="section panel"><div className="section-head"><div><h2>Tailscale VPN</h2><p>Chẩn đoán chỉ đọc từ Windows và Tailscale CLI.</p></div>
   <button onClick={refresh}><RefreshCw size={15}/> Làm mới</button></div>
   <div className="prefs-body">
    {vpn===undefined?<p>Đang kiểm tra…</p>:<>
     <p><strong>{vpn.installed?'Phát hiện Tailscale':'Chưa phát hiện cài đặt Tailscale chuẩn Windows'}</strong> · {tailState[vpn.backend]||'Chưa xác định'} · Dịch vụ {serviceState[vpn.service]?.toLowerCase()}</p>
     {!!vpn.addresses.length&&<p>Máy này {vpn.online?'đang online':'chưa có xác nhận online'} · {vpn.addresses.join(', ')}</p>}
     {!!vpn.adapters.length&&<ul className="vpn-adapters">{vpn.adapters.map(a=><li key={a.name}><strong>{a.name}</strong><small>{a.ipv4.join(', ')}</small></li>)}</ul>}
     {!!vpn.peers.length&&<details className="remote-guide"><summary>Thiết bị trung gian và tuyến ({vpn.peers.length})</summary>
      <ul className="vpn-adapters">{vpn.peers.map((peer,index)=><li key={peer.name+index}><strong>{peer.name} · {peer.online?'Online':'Offline'} · {paths[peer.path]}</strong>
       <small>{peer.addresses.join(', ')} · {peer.primaryRoutes.length?'Tuyến chính báo từ CLI '+peer.primaryRoutes.join(', '):'Chưa thấy tuyến chính IPv4'}</small></li>)}</ul></details>}
     <p>Kiểm tra phê duyệt tuyến và quyền truy cập trong trang quản trị Tailnet.</p>
    </>}
    <div className="actions"><button onClick={()=>open('local')}>Tải Tailscale</button>
     <button onClick={()=>open('tailscaleAdmin')}>Quản trị Tailnet <ExternalLink size={14}/></button>
     <button onClick={()=>open('subnet')}>Hướng dẫn Subnet Router <ExternalLink size={14}/></button></div>
   </div>
  </section>
  <section className="section panel"><div className="section-head"><div className="section-heading"><Route/><h2>Kiểm tra kết nối và thêm camera từ xa</h2></div></div>
   <form className="prefs-body" onSubmit={e=>{e.preventDefault();if(!busy)void test();}}>
    <div className="form-grid">
     <label>Kết nối<select value={target.method} onChange={e=>field('method',e.target.value as RemoteCamera['method'])}>
      {Object.entries(targetLabels).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
     <label>Địa điểm<select value={target.site} onChange={e=>field('site',e.target.value)}><option value="">Chưa gán</option>
      {locations.sites.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
     <label>IP LAN của thiết bị<input value={target.ip} placeholder="192.168.50.20" required maxLength={15} disabled={busy} onChange={e=>field('ip',e.target.value)}/></label>
     <label>Dải LAN từ xa<input value={target.cidr} placeholder="192.168.50.0/24" maxLength={18} disabled={busy} onChange={e=>field('cidr',e.target.value)}/></label>
     <label>Cổng RTSP<input value={target.port} type="number" min={1} max={65535} required disabled={busy} onChange={e=>field('port',e.target.value)}/></label>
     <label>Cổng ONVIF (tùy chọn)<input value={target.onvif} type="number" min={1} max={65535} disabled={busy} onChange={e=>field('onvif',e.target.value)}/></label>
    </div>
    <div className="actions"><button className="primary" disabled={busy}><Route size={16}/>{busy?'Đang kiểm tra…':'Kiểm tra tuyến và cổng TCP'}</button></div>
    {error&&<p className="notice error" role="alert">{error}</p>}
    {result&&<div className={'notice vpn-result '+(result.tcp==='open'?'':'error')} role="status">
     <strong>{result.ip}:{result.port}</strong>
     <p>RTSP · {tcpLabel[result.rtsp.tcp]} · {result.rtsp.ms} ms</p>
     {result.onvif&&<p>Cổng ONVIF {result.onvif.port} · {tcpLabel[result.onvif.tcp]} · {result.onvif.ms} ms</p>}
     <p>{result.route?'Tuyến Windows qua '+result.route.interfaceName+(result.route.vpnHint?' (giao diện VPN)':''):'Chưa đọc được giao diện tuyến Windows.'}
      {result.route?.gateway&&' · Gateway '+result.route.gateway}</p>
     <p>LAN máy này · {result.local.join(', ')||'Chưa rõ'} {result.remoteCidr&&' · LAN từ xa '+result.remoteCidr}</p>
     {!!result.intersect.length&&<p className="notice error">Dải LAN trùng {result.intersect.join(', ')}. Kiểm tra tuyến, đổi dải một nơi hoặc cấu hình lại định tuyến.</p>}
     {result.targetInRemote===false&&<p className="notice error">IP camera nằm ngoài dải LAN từ xa bạn vừa nhập.</p>}
     <p>Kiểm tra thiết bị và xem thử trong biểu mẫu tiếp theo để xác minh RTSP và ONVIF.</p>
     <div className="actions"><button type="button" onClick={()=>add(false)}><Plus size={15}/> Thêm camera</button>
      <button type="button" onClick={()=>add(true)}><Plus size={15}/> Thêm đầu ghi NVR</button></div>
    </div>}
   </form>
  </section>
  <LocationsPanel catalog={locations} update={updateLocations} notify={notify} subjects={cameras}/>
  <section className="section panel"><div className="section-head"><h2>Hướng dẫn sử dụng</h2></div>
   <div className="prefs-body">
    <details className="remote-guide"><summary>Đăng nhập IMOU MCP</summary>
     <ol className="vpn-steps"><li>Chọn vùng tài khoản trong mục IMOU MCP rồi nhấn Đăng nhập IMOU.</li><li>Đăng nhập và cấp quyền trong trình duyệt chính thức. Giữ FIRE đang mở để nhận callback Windows.</li>
      <li>Quay lại FIRE, đồng bộ, chọn kênh, đặt tên và gán địa điểm.</li><li>Thêm nguồn video LAN/VPN. Ghép khi FIRE xác nhận serial và nguồn ONVIF.</li>
      <li>Dùng Ngắt liên kết tài khoản để xóa phiên và danh sách MCP trên FIRE. Kiểm tra mục quản lý quyền trong Imou để thu hồi quyền cấp cho ứng dụng.</li>
      <li>Nếu xác thực lỗi, kiểm tra đúng vùng Imou, thử lại sau khi hết giới hạn yêu cầu và giữ cửa sổ FIRE mở trong lúc cấp quyền.</li></ol></details>
    <details className="remote-guide"><summary>EZVIZ qua LAN hoặc VPN</summary>
     <ol className="vpn-steps"><li>Kiểm tra model và tùy chọn truy cập LAN trong ứng dụng EZVIZ.</li><li>Kết nối VPN tới mạng camera nếu xem từ xa.</li><li>Dùng IP LAN, ONVIF hoặc RTSP, cùng Verification Code hoặc mật khẩu LAN của thiết bị rồi xem thử.</li></ol></details>
    <details className="remote-guide"><summary>Từng bước cài Tailscale VPN</summary>
     <div className="vpn-diagram" aria-label="FIRE qua Tailnet và Subnet Router đến camera"><span>Máy chạy FIRE</span> → <span>Tailnet</span> → <span>Subnet Router</span> → <span>Camera LAN</span></div>
     <ol className="vpn-steps">{tailscale.map(step=><li key={step}>{step}</li>)}</ol>
     <div className="actions"><button onClick={()=>copy('tailscaleStatus')}>Sao chép tailscale status --json</button>
      <button onClick={()=>copy('windowsRoute')}>Sao chép route print -4</button>
      <button onClick={()=>open('tailscaleCli')}>Tham chiếu lệnh chính thức <ExternalLink size={14}/></button></div></details>
    <details className="remote-guide"><summary>Từng bước cài WireGuard VPN</summary>
     <ol className="vpn-steps">{wireguard.map(step=><li key={step}>{step}</li>)}</ol></details>
    <details className="remote-guide"><summary>Câu hỏi thường gặp</summary>
     <dl>{faq.map(([question,answer])=><div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl></details>
   </div>
  </section>
 </div>;
}

