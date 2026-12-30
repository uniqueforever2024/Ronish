import React, { useEffect, useState } from "react";
import {
  Aperture, ArrowUpRight, Camera, Heart, LogOut, Mail, Plus, Trash2, UploadCloud, X
} from "lucide-react";
import { isConfigured, supabase } from "./supabase";

const providedAlbum = {
  id: "provided-google-photos-album",
  title: "Google Photos album",
  url: "https://photos.app.goo.gl/3Huw1y6DpRgFHHWz9",
  description: "Shared moments"
};

function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(true);
  const [section, setSection] = useState("albums");
  const [albums, setAlbums] = useState([providedAlbum]);
  const [media, setMedia] = useState([]);
  const [messages, setMessages] = useState([]);
  const [notice, setNotice] = useState("");
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [messageForm, setMessageForm] = useState({ title: "", body: "" });
  const [uploading, setUploading] = useState(false);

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
      else {
        setProfile(null);
        setAlbums([providedAlbum]);
        setMessages([]);
        setMedia([]);
        setBusy(false);
      }
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session && profile) loadContent();
  }, [session, profile]);

  async function loadProfile(accountId) {
    setBusy(true);
    const { data, error } = await supabase.from("profiles")
      .select("id, role, display_name").eq("id", accountId).single();
    if (error) setNotice("Your account profile is not ready. Please contact the administrator.");
    setProfile(data || null);
    setBusy(false);
  }

  async function loadContent() {
    const [albumResult, messageResult, mediaResult] = await Promise.all([
      supabase.from("albums").select("*").order("created_at", { ascending: false }),
      supabase.from("messages").select("*").order("created_at", { ascending: false }),
      supabase.from("media").select("*").order("created_at", { ascending: false })
    ]);
    if (!albumResult.error) {
      const savedAlbums = albumResult.data || [];
      setAlbums(savedAlbums.some(item => item.url === providedAlbum.url)
        ? savedAlbums : [providedAlbum, ...savedAlbums]);
    }
    if (!messageResult.error) setMessages(messageResult.data || []);
    if (!mediaResult.error) {
      const signedMedia = await Promise.all((mediaResult.data || []).map(async item => {
        const { data } = await supabase.storage.from("ronish-media")
          .createSignedUrl(item.storage_path, 60 * 60);
        return { ...item, url: data?.signedUrl || "" };
      }));
      setMedia(signedMedia);
    }
  }

  async function signIn(event) {
    event.preventDefault();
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

  async function signOut() {
    await supabase.auth.signOut();
    setSection("albums");
  }

  async function uploadMedia(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      setNotice("Choose an image or video file.");
      event.target.value = "";
      return;
    }
    setUploading(true);
    setNotice("");
    const safeName = Date.now() + "-" + file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
    const path = session.user.id + "/" + safeName;
    try {
      const { error: uploadError } = await supabase.storage.from("ronish-media").upload(path, file);
      if (uploadError) throw uploadError;
      const { error } = await supabase.from("media").insert({
        title: file.name,
        media_type: file.type.startsWith("video/") ? "video" : "image",
        storage_path: path,
        url: "",
        created_by: session.user.id
      });
      if (error) throw error;
      setNotice("Added to the album.");
      await loadContent();
    } catch (error) {
      setNotice(error?.message || "Upload failed. Please try again.");
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  async function removeMedia(item) {
    if (!confirm("Remove this photo or video?")) return;
    const { error: storageError } = await supabase.storage.from("ronish-media").remove([item.storage_path]);
    const { error } = await supabase.from("media").delete().eq("id", item.id);
    if (error || storageError) setNotice(error?.message || storageError.message);
    else await loadContent();
  }

  async function addMessage(event) {
    event.preventDefault();
    setNotice("");
    const { data: member, error: memberError } = await supabase.from("profiles")
      .select("id").eq("role", "member").limit(1).maybeSingle();
    if (memberError || !member) {
      setNotice("The member account is not ready yet.");
      return;
    }
    const { error } = await supabase.from("messages").insert({
      title: messageForm.title.trim(),
      body: messageForm.body.trim(),
      recipient_user_id: member.id,
      created_by: session.user.id
    });
    if (error) setNotice(error.message);
    else {
      setMessageForm({ title: "", body: "" });
      setNotice("Message saved.");
      await loadContent();
    }
  }

  async function removeMessage(id) {
    if (!confirm("Remove this message?")) return;
    const { error } = await supabase.from("messages").delete().eq("id", id);
    if (error) setNotice(error.message);
    else await loadContent();
  }

  async function removeAlbum(id) {
    if (!confirm("Remove this album link?")) return;
    const { error } = await supabase.from("albums").delete().eq("id", id);
    if (error) setNotice(error.message);
    else await loadContent();
  }

  if (!isConfigured) return <SetupScreen />;
  if (busy) return <div className="loading"><Aperture className="spin" aria-hidden="true" /></div>;
  if (!session) {
    return <Login userId={userId} setUserId={setUserId} password={password}
      setPassword={setPassword} onSubmit={signIn} notice={notice} busy={busy} />;
  }
  if (!profile) {
    return <div className="loading"><p>{notice || "Account profile unavailable."}</p>
      <button className="logout-button" onClick={signOut}>Sign out</button></div>;
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="#albums" onClick={event => { event.preventDefault(); setSection("albums"); }}>
          <span className="brand-mark"><Heart size={18} fill="currentColor" /></span>
          <span className="brand-name">ronish<span>.</span></span>
        </a>
        <nav className="section-nav" aria-label="Main sections">
          <button className={section === "albums" ? "active" : ""} onClick={() => setSection("albums")}>
            <Camera size={17} /> Albums
          </button>
          <button className={section === "messages" ? "active" : ""} onClick={() => setSection("messages")}>
            <Mail size={17} /> Messages
          </button>
        </nav>
        <div className="header-actions">
          <span className="profile-name">{profile.display_name || (isAdmin ? "Admin" : "Ronish")}</span>
          <button className="logout-button" onClick={signOut}><LogOut size={16} /><span>Sign out</span></button>
        </div>
      </header>

      <main className="page-container">
        {notice && <div className="notice" role="status"><span>{notice}</span>
          <button aria-label="Dismiss" onClick={() => setNotice("")}><X size={16} /></button>
        </div>}
        {section === "albums" && <Albums albums={albums} media={media} isAdmin={isAdmin}
          uploading={uploading} onUpload={uploadMedia} onRemoveMedia={removeMedia}
          onRemoveAlbum={removeAlbum} />}
        {section === "messages" && <Messages messages={messages} isAdmin={isAdmin}
          messageForm={messageForm} setMessageForm={setMessageForm}
          onSubmit={addMessage} onRemove={removeMessage} />}
      </main>
    </div>
  );
}

function Login({ userId, setUserId, password, setPassword, onSubmit, notice, busy }) {
  return (
    <div className="login-page">
      <form onSubmit={onSubmit} className="login-card login-minimal" aria-label="Sign in">
        <label className="sr-only" htmlFor="login-user-id">User ID</label>
        <input id="login-user-id" type="text" autoComplete="username" autoCapitalize="none"
          spellCheck="false" required value={userId} onChange={event => setUserId(event.target.value)}
          placeholder="User ID" />
        <label className="sr-only" htmlFor="login-password">Password</label>
        <input id="login-password" type="password" autoComplete="current-password" required
          value={password} onChange={event => setPassword(event.target.value)} placeholder="Password" />
        <button type="submit" className="login-submit" aria-label="Sign in" disabled={busy}>
          <ArrowUpRight size={21} aria-hidden="true" />
        </button>
        {notice && <div role="alert" className="form-error">{notice}</div>}
      </form>
    </div>
  );
}

function SetupScreen() {
  return (
    <div className="setup-page">
      <div className="login-card setup-card">
        <div className="login-logo"><Aperture /></div>
        <div className="eyebrow">ONE-TIME SETUP</div>
        <h1>Connect <em>ronish.</em></h1>
        <p className="muted">Add your Supabase project credentials to enable secure sign-in and storage.</p>
        <ol><li>Create a Supabase project.</li><li>Add these environment variables:</li></ol>
        <pre>VITE_SUPABASE_URL{"\n"}VITE_SUPABASE_ANON_KEY</pre>
      </div>
    </div>
  );
}

function Albums({ albums, media, isAdmin, uploading, onUpload, onRemoveMedia, onRemoveAlbum }) {
  return (
    <section className="content-section" aria-labelledby="albums-title">
      <div className="section-heading">
        <div><div className="eyebrow">YOUR COLLECTION</div><h1 id="albums-title">Albums</h1>
          <p>Photos and videos, together in one place.</p></div>
        {isAdmin && <label className="upload-action">
          <input type="file" accept="image/*,video/*" onChange={onUpload} disabled={uploading} />
          <Plus size={17} /><span>{uploading ? "Adding..." : "Add photos or videos"}</span>
        </label>}
      </div>

      <div className="album-links">
        {albums.map(album => <div className="album-link-row" key={album.id}>
          <span className="album-link-icon"><Camera size={17} /></span>
          <div className="album-link-copy"><strong>{album.title}</strong>
            <span>{album.description || "Shared photo album"}</span></div>
          <a href={album.url} className="album-link-action">Open in this tab <ArrowUpRight size={15} /></a>
          {isAdmin && album.id !== providedAlbum.id &&
            <button className="plain-icon danger" onClick={() => onRemoveAlbum(album.id)} aria-label="Remove album link">
              <Trash2 size={16} />
            </button>}
        </div>)}
      </div>

      {media.length ? <div className="media-grid">
        {media.map(item => <article className="media-item" key={item.id}>
          <div className="media-preview">
            {item.media_type === "video"
              ? <video src={item.url} controls preload="metadata" playsInline />
              : <img src={item.url} alt={item.title} loading="lazy" />}
            {isAdmin && <button className="media-remove" onClick={() => onRemoveMedia(item)}
              aria-label={"Remove " + item.title}><Trash2 size={16} /></button>}
          </div>
          <div className="media-caption">{item.title}</div>
        </article>)}
      </div> : <p className="empty-copy">Your photos and videos will appear here.</p>}
    </section>
  );
}

function Messages({ messages, isAdmin, messageForm, setMessageForm, onSubmit, onRemove }) {
  return (
    <section className="content-section" aria-labelledby="messages-title">
      <div className="section-heading">
        <div><div className="eyebrow">JUST FOR YOU</div><h1 id="messages-title">Messages</h1>
          <p>Personal notes saved in your private space.</p></div>
      </div>
      {isAdmin && <form className="message-compose" onSubmit={onSubmit}>
        <label className="sr-only" htmlFor="message-title">Message title</label>
        <input id="message-title" required maxLength={120} placeholder="Message title"
          value={messageForm.title} onChange={event => setMessageForm({...messageForm, title: event.target.value})} />
        <label className="sr-only" htmlFor="message-body">Message</label>
        <textarea id="message-body" required rows={2} placeholder="Write a personal message..."
          value={messageForm.body} onChange={event => setMessageForm({...messageForm, body: event.target.value})} />
        <button className="send-message" type="submit"><Mail size={16} /> Send</button>
      </form>}
      {messages.length ? <div className="message-list">
        {messages.map(message => <article className="message-item" key={message.id}>
          <div className="message-item-head">
            <time dateTime={message.created_at}>{new Date(message.created_at)
              .toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</time>
            {isAdmin && <button className="plain-icon danger" onClick={() => onRemove(message.id)}
              aria-label={"Remove " + message.title}><Trash2 size={16} /></button>}
          </div>
          <h2>{message.title}</h2><p>{message.body}</p>
        </article>)}
      </div> : <p className="empty-copy">There are no messages yet.</p>}
    </section>
  );
}

export default App;
