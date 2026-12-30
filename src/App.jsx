import React, { useEffect, useMemo, useState } from "react";
import {
  Aperture, ArrowUpRight, Camera, Check, ChevronRight, Film, Image as ImageIcon,
  LayoutDashboard, LogOut, Mail, Menu, Plus, Shield, Trash2, UploadCloud, X
} from "lucide-react";
import { isConfigured, supabase } from "./supabase";

const emptyForm = { title: "", url: "", description: "" };
const providedAlbum = {
  id: "provided-google-photos-album",
  title: "Ronish Google Photos album",
  url: "https://photos.app.goo.gl/3Huw1y6DpRgFHHWz9",
  description: "Shared Google Photos album."
};

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(true);
  const [tab, setTab] = useState("overview");
  const [albums, setAlbums] = useState([]);
  const [messages, setMessages] = useState([]);
  const [media, setMedia] = useState([]);
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [albumForm, setAlbumForm] = useState(emptyForm);
  const [messageForm, setMessageForm] = useState({ title: "", body: "" });
  const [uploading, setUploading] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);

  const isAdmin = profile?.role === "admin";

  useEffect(() => {
    if (!supabase) { setBusy(false); return; }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) loadProfile(data.session.user.id);
      else setBusy(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (next) loadProfile(next.user.id);
      else { setProfile(null); setAlbums([]); setMessages([]); setMedia([]); setBusy(false); }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => { if (session && profile) loadContent(); }, [session, profile]);

  async function loadProfile(userId) {
    setBusy(true);
    const { data, error } = await supabase.from("profiles").select("id, role, display_name").eq("id", userId).single();
    if (error) setNotice("Your profile is not ready. Ask the administrator to finish the database setup.");
    setProfile(data || null);
    setBusy(false);
  }

  async function loadContent() {
    const [a, m, v] = await Promise.all([
      supabase.from("albums").select("*").order("created_at", { ascending: false }),
      supabase.from("messages").select("*").order("created_at", { ascending: false }),
      supabase.from("media").select("*").order("created_at", { ascending: false })
    ]);
    if (!a.error) {
      const savedAlbums = a.data || [];
      setAlbums(savedAlbums.some(album => album.url === providedAlbum.url)
        ? savedAlbums
        : [providedAlbum, ...savedAlbums]);
    }
    if (!m.error) setMessages(m.data || []);
    if (!v.error) {
      const withSignedUrls = await Promise.all((v.data || []).map(async item => {
        const { data: signed } = await supabase.storage.from("ronish-media").createSignedUrl(item.storage_path, 60 * 60);
        return { ...item, url: signed?.signedUrl || "" };
      }));
      setMedia(withSignedUrls);
    }
  }

  async function signOut() { await supabase.auth.signOut(); setTab("overview"); }

  async function signIn(e) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.functions.invoke("ronish-login", {
        body: { loginId: userId.trim(), password }
      });
      if (error || !data?.access_token || !data?.refresh_token) {
        setNotice(data?.error || "User ID or password is incorrect.");
        setBusy(false);
        return;
      }
      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token
      });
      if (sessionError) throw sessionError;
      setPassword("");
    } catch {
      setNotice("User ID or password is incorrect.");
      setBusy(false);
    }
  }

  async function addAlbum(e) {
    e.preventDefault(); setNotice("");
    const { error } = await supabase.from("albums").insert({
      title: albumForm.title.trim(), url: albumForm.url.trim(),
      description: albumForm.description.trim(), created_by: session.user.id
    });
    if (error) setNotice(error.message);
    else { setAlbumForm(emptyForm); setNotice("Album link added."); loadContent(); }
  }

  async function removeAlbum(id) {
    if (!confirm("Remove this album link?")) return;
    const { error } = await supabase.from("albums").delete().eq("id", id);
    if (error) setNotice(error.message); else loadContent();
  }

  async function addMessage(e) {
    e.preventDefault(); setNotice("");
    const { data: member, error: memberError } = await supabase.from("profiles")
      .select("id").eq("role", "member").limit(1).maybeSingle();
    if (memberError || !member) { setNotice("No member account was found. Create the member login first."); return; }
    const { error } = await supabase.from("messages").insert({
      title: messageForm.title.trim(), body: messageForm.body.trim(),
      recipient_user_id: member.id, created_by: session.user.id
    });
    if (error) setNotice(error.message);
    else { setMessageForm({ title: "", body: "" }); setNotice("Personal message saved."); loadContent(); }
  }

  async function removeMessage(id) {
    if (!confirm("Delete this message?")) return;
    const { error } = await supabase.from("messages").delete().eq("id", id);
    if (error) setNotice(error.message); else loadContent();
  }

  async function uploadMedia(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("video/") && !file.type.startsWith("image/")) {
      setNotice("Choose an image or video file."); return;
    }
    setUploading(true); setNotice("");
    const safeName = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
    const path = `${session.user.id}/${safeName}`;
    const { error: uploadError } = await supabase.storage.from("ronish-media").upload(path, file);
    if (uploadError) { setNotice(uploadError.message); setUploading(false); return; }
    const { error } = await supabase.from("media").insert({
      title: file.name, media_type: file.type.startsWith("video/") ? "video" : "image",
      storage_path: path, url: "", created_by: session.user.id
    });
    if (error) setNotice(error.message); else { setNotice("Media uploaded."); loadContent(); }
    setUploading(false); e.target.value = "";
  }

  async function removeMedia(item) {
    if (!confirm("Delete this uploaded file?")) return;
    const { error: storageError } = await supabase.storage.from("ronish-media").remove([item.storage_path]);
    const { error } = await supabase.from("media").delete().eq("id", item.id);
    if (error || storageError) setNotice(error?.message || storageError.message);
    else loadContent();
  }

  const nav = [
    ["overview", "Overview", LayoutDashboard],
    ["albums", "Photo albums", Camera],
    ["videos", "Photos & videos", Film],
    ["messages", "Messages", Mail],
    ...(isAdmin ? [["manage", "Admin studio", Shield]] : [])
  ];

  if (!isConfigured) return <SetupScreen />;
  if (busy) return <div className="loading"><Aperture className="spin" /><span>Opening ronish…</span></div>;
  if (!session) return <Login userId={userId} setUserId={setUserId} password={password} setPassword={setPassword} onSubmit={signIn} notice={notice} busy={busy} />;

  if (!profile) return <div className="loading"><p>{notice || "Loading account…"}</p><button className="button secondary" onClick={signOut}>Sign out</button></div>;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand"><span className="brand-mark"><Aperture size={21}/></span><span>ronish<small>PRIVATE MEDIA</small></span><button className="icon-button mobile-close" onClick={() => setMobileNav(false)}><X/></button></div>
        <div className="workspace-label">WORKSPACE</div>
        <nav>{nav.map(([id, label, Icon]) => <button key={id} className={`nav-item ${tab === id ? "active" : ""}`} onClick={() => { setTab(id); setMobileNav(false); }}><Icon size={18}/><span>{label}</span>{tab === id && <ChevronRight size={15}/>}</button>)}</nav>
        <div className="sidebar-bottom"><div className="account-chip"><div className="avatar">{isAdmin ? "A" : "R"}</div><div><strong>{profile.display_name || (isAdmin ? "Administrator" : "Member")}</strong><small>{isAdmin ? "ADMIN ACCESS" : "MEMBER ACCESS"}</small></div></div><button className="nav-item logout" onClick={signOut}><LogOut size={18}/>Sign out</button></div>
      </aside>
      {mobileNav && <div className="scrim" onClick={() => setMobileNav(false)} />}
      <main className="main">
        <header className="topbar"><button className="icon-button menu-button" onClick={() => setMobileNav(true)}><Menu/></button><div className="crumb">ronish <span>/</span> {nav.find(n => n[0] === tab)?.[1]}</div><div className="topbar-right"><span className="secure"><span/> PRIVATE SPACE</span><div className="avatar small-avatar">{isAdmin ? "A" : "R"}</div></div></header>
        <div className="content">
          {notice && <div className="notice"><span>{notice}</span><button onClick={() => setNotice("")}><X size={15}/></button></div>}
          {tab === "overview" && <Overview albums={albums} messages={messages} media={media} isAdmin={isAdmin} setTab={setTab}/>}
          {tab === "albums" && <Albums albums={albums} isAdmin={isAdmin} removeAlbum={removeAlbum}/>}
          {tab === "videos" && <Media media={media} isAdmin={isAdmin} removeMedia={removeMedia}/>}
          {tab === "messages" && <Messages messages={messages} isAdmin={isAdmin} removeMessage={removeMessage}/>}
          {tab === "manage" && isAdmin && <AdminStudio albumForm={albumForm} setAlbumForm={setAlbumForm} addAlbum={addAlbum} messageForm={messageForm} setMessageForm={setMessageForm} addMessage={addMessage} uploadMedia={uploadMedia} uploading={uploading} />}
        </div>
        <footer>ronish <span>·</span> A private place for your memories</footer>
      </main>
    </div>
  );
}

function Login({ userId, setUserId, password, setPassword, onSubmit, notice, busy }) {
  return <div className="login-page"><form onSubmit={onSubmit} className="login-card login-minimal" aria-label="Sign in"><label className="sr-only" htmlFor="login-user-id">User ID</label><input id="login-user-id" type="text" autoComplete="username" autoCapitalize="none" spellCheck="false" required value={userId} onChange={e => setUserId(e.target.value)} placeholder="User ID"/><label className="sr-only" htmlFor="login-password">Password</label><input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Password"/><button type="submit" className="login-submit" aria-label={busy ? "Signing in" : "Sign in"} disabled={busy}>{busy ? <span className="sr-only">Signing in</span> : <ArrowUpRight size={21} aria-hidden="true"/>}</button>{notice && <div role="alert" className="form-error">{notice}</div>}</form></div>;
}
function SetupScreen() {
  return <div className="setup-page"><div className="login-card setup-card"><div className="login-logo"><Aperture/></div><div className="eyebrow">ONE-TIME SETUP</div><h1>Connect <em>ronish.</em></h1><p className="muted">Add your Supabase project credentials to enable secure sign-in and storage.</p><ol><li>Create a Supabase project.</li><li>Copy the Project URL and anon/public key into Netlify environment variables:</li></ol><pre>VITE_SUPABASE_URL{'\n'}VITE_SUPABASE_ANON_KEY</pre><p className="muted tiny">Then run the SQL setup script included in this project and redeploy.</p></div></div>;
}

function PageTitle({ eyebrow, title, desc, action }) {
  return <div className="page-title"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="muted">{desc}</p></div>{action}</div>;
}

function Overview({ albums, messages, media, isAdmin, setTab }) {
  return <><PageTitle eyebrow="YOUR SPACE" title="Good to see you." desc="Your private collection, all in one place."/><div className="welcome-panel"><div><div className="eyebrow light">A LITTLE SPACE FOR WHAT MATTERS</div><h2>Memories live<br/>better <em>together.</em></h2><p>Your photos, videos and notes are gathered here, just for you.</p></div><div className="welcome-orbit"><div className="orbit-ring ring-a"/><div className="orbit-ring ring-b"/><Aperture size={62} strokeWidth={1}/></div></div><div className="stats-grid"><Stat icon={Camera} label="PHOTO ALBUMS" value={albums.length}/><Stat icon={Film} label="UPLOADED MEDIA" value={media.length}/><Stat icon={Mail} label="PERSONAL MESSAGES" value={messages.length}/></div><div className="section-heading"><div><h2>Quick access</h2><p className="muted">Pick up where you left off.</p></div></div><div className="quick-grid"><Quick icon={ImageIcon} title="Photo albums" desc="Open your Google Photos collections" onClick={() => setTab("albums")}/><Quick icon={Film} title="Photos & videos" desc="Browse uploaded memories" onClick={() => setTab("videos")}/><Quick icon={Mail} title="Personal messages" desc="Read notes saved for you" onClick={() => setTab("messages")}/></div>{isAdmin && <div className="admin-hint"><Shield size={17}/><span><strong>Administrator mode</strong> — manage albums, uploads and personal messages in Admin studio.</span><button onClick={() => setTab("manage")}>Open studio <ArrowUpRight size={15}/></button></div>}</>;
}
function Stat({icon:Icon,label,value}) { return <div className="stat-card"><div className="stat-icon"><Icon size={18}/></div><div><strong>{value}</strong><span>{label}</span></div></div>; }
function Quick({icon:Icon,title,desc,onClick}) { return <button className="quick-card" onClick={onClick}><div className="quick-icon"><Icon size={20}/></div><div><strong>{title}</strong><p>{desc}</p></div><ArrowUpRight size={17} className="quick-arrow"/></button>; }

function Albums({ albums, isAdmin, removeAlbum }) {
  return <><PageTitle eyebrow="YOUR COLLECTION" title="Photo albums" desc="Google Photos collections shared with this private space."/><div className="album-grid">{albums.length ? albums.map(a => <article className="album-card" key={a.id}><div className="album-art"><div className="album-art-inner"><ImageIcon size={35}/></div><span>GOOGLE PHOTOS</span></div><div className="album-info"><div><h3>{a.title}</h3><p>{a.description || "A collection of shared moments."}</p></div><a className="button primary compact" href={a.url}>Open album <ArrowUpRight size={15}/></a>{isAdmin && a.id !== providedAlbum.id && <button className="text-danger" onClick={() => removeAlbum(a.id)}><Trash2 size={14}/> Remove link</button>}</div></article>) : <Empty icon={Camera} title="No albums yet" text="Your administrator hasn't added any Google Photos albums yet."/>}</div><div className="info-note"><span>i</span><p>Google Photos shared albums do not have a supported inline embed. Uploaded photos and videos appear in Ronish; album links open in this tab.</p></div></>;
}

function Media({ media, isAdmin, removeMedia }) {
  return <><PageTitle eyebrow="YOUR LIBRARY" title="Photos & videos" desc="Media uploaded by your administrator."/><div className="media-grid">{media.length ? media.map(item => <article className="media-card" key={item.id}><div className="media-preview">{item.media_type === "video" ? <video src={item.url} controls preload="metadata"/> : <img src={item.url} alt={item.title}/>}</div><div className="media-meta"><div><strong>{item.title}</strong><small>{item.media_type === "video" ? "VIDEO" : "IMAGE"}</small></div>{isAdmin && <button className="icon-button danger-icon" onClick={() => removeMedia(item)} aria-label="Delete media"><Trash2 size={16}/></button>}</div></article>) : <Empty icon={Film} title="Your media library is quiet" text="Photos and videos uploaded by the administrator will appear here."/>}</div></>;
}

function Messages({ messages, isAdmin, removeMessage }) {
  return <><PageTitle eyebrow="A NOTE FOR YOU" title="Personal messages" desc="Thoughts and messages saved especially for this account."/><div className="message-list">{messages.length ? messages.map(m => <article className="message-card" key={m.id}><div className="message-mark"><Mail size={18}/></div><div className="message-content"><div className="message-date">{new Date(m.created_at).toLocaleDateString(undefined,{day:"numeric",month:"long",year:"numeric"})}</div><h3>{m.title}</h3><p>{m.body}</p></div>{isAdmin && <button className="icon-button danger-icon" onClick={() => removeMessage(m.id)} aria-label="Delete message"><Trash2 size={16}/></button>}</article>) : <Empty icon={Mail} title="No messages yet" text="Personal messages from your administrator will appear here."/>}</div></>;
}

function AdminStudio({ albumForm, setAlbumForm, addAlbum, messageForm, setMessageForm, addMessage, uploadMedia, uploading }) {
  return <><PageTitle eyebrow="CONTROL ROOM" title="Admin studio" desc="Manage the content available in the ronish private space."/><div className="admin-grid"><section className="admin-card"><div className="admin-card-head"><div className="admin-card-icon"><Camera/></div><div><h2>Add Google Photos album</h2><p>Save a shared album link for the member dashboard.</p></div></div><form onSubmit={addAlbum} className="admin-form"><label>Album title<input required value={albumForm.title} onChange={e => setAlbumForm({...albumForm,title:e.target.value})} placeholder="e.g. Family moments"/></label><label>Google Photos sharing URL<input required type="url" value={albumForm.url} onChange={e => setAlbumForm({...albumForm,url:e.target.value})} placeholder="https://photos.app.goo.gl/…"/></label><label>Description <span className="optional">OPTIONAL</span><textarea rows="3" value={albumForm.description} onChange={e => setAlbumForm({...albumForm,description:e.target.value})} placeholder="A short description…"/></label><button className="button primary"><Plus size={16}/> Save album link</button></form></section><section className="admin-card"><div className="admin-card-head"><div className="admin-card-icon"><UploadCloud/></div><div><h2>Upload photo or video</h2><p>Files are stored in your private Supabase media bucket.</p></div></div><label className="upload-drop"><input type="file" accept="image/*,video/*" onChange={uploadMedia} disabled={uploading}/><UploadCloud size={27}/><strong>{uploading ? "Uploading…" : "Choose a photo or video"}</strong><span>Images and videos · Admin only</span></label><div className="security-caption"><Shield size={14}/> Only administrator accounts can upload media.</div></section><section className="admin-card message-admin"><div className="admin-card-head"><div className="admin-card-icon"><Mail/></div><div><h2>Write a personal message</h2><p>Save a note for the shared member account.</p></div></div><form onSubmit={addMessage} className="admin-form"><label>Message title<input required value={messageForm.title} onChange={e => setMessageForm({...messageForm,title:e.target.value})} placeholder="A note for you"/></label><label>Message<textarea required rows="4" value={messageForm.body} onChange={e => setMessageForm({...messageForm,body:e.target.value})} placeholder="Write your message…"/></label><button className="button primary"><Plus size={16}/> Save personal message</button></form></section><section className="admin-card admin-info"><div className="admin-card-icon"><Shield/></div><h2>Access & security</h2><p>Sign-in credentials and administrator access are managed in Supabase Authentication. Role permissions are enforced by database policies, not just by this interface.</p><div className="security-caption"><Check size={14}/> Row Level Security policies included</div></section></div></>;
}

function Empty({icon:Icon,title,text}) { return <div className="empty-state"><div><Icon size={25}/></div><h3>{title}</h3><p>{text}</p></div>; }

export default App;
