/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef } from "react";
import { io, Socket } from "socket.io-client";
import { GoogleGenAI } from "@google/genai";
import { getLLMResponse, LLMProvider } from "./services/llmService";
import { 
  auth, 
  db, 
  googleProvider, 
  signInWithPopup, 
  onAuthStateChanged, 
  doc, 
  getDoc, 
  setDoc, 
  collection, 
  addDoc, 
  onSnapshot, 
  query, 
  orderBy, 
  limit,
  handleFirestoreError,
  OperationType
} from "./firebase";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { 
  MessageSquare, 
  Settings, 
  Brain, 
  Database, 
  User, 
  QrCode, 
  RefreshCw, 
  Shield, 
  FolderTree,
  Cpu,
  Globe,
  Terminal
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export default function App() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [status, setStatus] = useState("disconnected");
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("status");
  const [logs, setLogs] = useState<{msg: string, type: 'info' | 'error' | 'ai', timestamp?: any}[]>([]);
  const logsEndRef = useRef<HTMLDivElement>(null);
  const [user, setUser] = useState<any>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  // Settings State
  const [settings, setSettings] = useState({
    botName: "Orion AI",
    personality: "You are a helpful and intelligent assistant named Orion. You are professional yet friendly.",
    useRAG: true,
    useMemory: true,
    defaultProvider: "gemini" as LLMProvider,
    apiKeys: {
      openai: "",
      openrouter: "",
      elevenlabs: "",
      cohere: "",
      github: ""
    },
    localModels: {
      lmstudio: "http://localhost:1234/v1",
      ollama: "http://localhost:11434/api"
    }
  });

  const addLog = async (msg: string, type: 'info' | 'error' | 'ai' = 'info') => {
    // Local state update
    setLogs(prev => [...prev, { msg, type, timestamp: new Date() }].slice(-50));
    
    // Firestore persistence
    if (user) {
      try {
        await addDoc(collection(db, "logs"), {
          msg,
          type,
          timestamp: new Date(),
          uid: user.uid
        });
      } catch (error) {
        console.error("Failed to persist log:", error);
      }
    }
  };

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setIsAuthReady(true);
      if (currentUser) {
        addLog(`User authenticated: ${currentUser.email}`);
      }
    });
    return () => unsubscribe();
  }, []);

  // Load Settings from Firestore
  useEffect(() => {
    if (!user) return;

    const loadSettings = async () => {
      try {
        const docRef = doc(db, "config", "bot");
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          setSettings(docSnap.data() as any);
          addLog("Settings loaded from Firestore");
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, "config/bot");
      }
    };

    loadSettings();
  }, [user]);

  // Real-time Logs from Firestore
  useEffect(() => {
    if (!user) return;

    const q = query(collection(db, "logs"), orderBy("timestamp", "desc"), limit(50));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const newLogs = snapshot.docs.map(doc => doc.data()).reverse();
      setLogs(newLogs as any);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, "logs");
    });

    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    const newSocket = io();
    setSocket(newSocket);

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    newSocket.on("whatsapp-status", (newStatus: string) => {
      setStatus(newStatus);
      addLog(`WhatsApp Status: ${newStatus}`);
      if (newStatus === "connected") {
        setQrCode(null);
        toast.success("WhatsApp Connected!");
      }
    });

    newSocket.on("whatsapp-qr", (qr: string) => {
      setQrCode(qr);
      addLog("New QR Code received");
      toast.info("New QR Code received. Please scan.");
    });

    newSocket.on("new-message", async (data: { from: string, body: string }) => {
      addLog(`Message from ${data.from}: ${data.body}`, 'info');
      
      // Process with selected LLM
      try {
        addLog(`Processing with ${settings.defaultProvider.toUpperCase()}...`, 'ai');
        const replyText = await getLLMResponse(data.body, {
          provider: settings.defaultProvider,
          personality: settings.personality,
          apiKeys: settings.apiKeys,
          localModels: settings.localModels
        });

        addLog(`AI Reply: ${replyText}`, 'ai');
        
        newSocket.emit('ai-reply', {
          to: data.from,
          text: replyText
        });
      } catch (error) {
        addLog(`AI Error: ${error instanceof Error ? error.message : String(error)}`, 'error');
        toast.error("AI processing failed");
      }
    });

    return () => {
      newSocket.disconnect();
    };
  }, [settings.personality, user]);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const initializeWhatsApp = async () => {
    try {
      const resp = await fetch("/api/whatsapp/initialize", { method: "POST" });
      const data = await resp.json();
      toast.info(data.message);
    } catch (error) {
      toast.error("Failed to initialize WhatsApp");
    }
  };

  const saveSettings = async () => {
    if (!user) {
      toast.error("You must be logged in to save settings.");
      return;
    }
    try {
      await setDoc(doc(db, "config", "bot"), {
        ...settings,
        updatedAt: new Date().toISOString()
      });
      addLog("Settings saved to Firestore");
      toast.success("Settings saved successfully!");
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, "config/bot");
    }
  };

  const handleLogin = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      toast.error("Login failed");
    }
  };

  const handleLogout = async () => {
    try {
      await auth.signOut();
      toast.info("Logged out");
    } catch (error) {
      toast.error("Logout failed");
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans selection:bg-zinc-700">
      <div className="max-w-7xl mx-auto p-4 md:p-8">
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-zinc-800 rounded-xl border border-zinc-700">
              <MessageSquare className="w-8 h-8 text-zinc-100" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Orion Dashboard</h1>
              <p className="text-zinc-500 text-sm">Headless WhatsApp AI Management</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {user ? (
              <div className="flex items-center gap-3">
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-medium">{user.displayName}</p>
                  <p className="text-[10px] text-zinc-500">{user.email}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={handleLogout}>Logout</Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" onClick={handleLogin}>Login with Google</Button>
            )}
            <Separator orientation="vertical" className="h-8 bg-zinc-800" />
            <Badge variant={status === "connected" ? "default" : "outline"} className={status === "connected" ? "bg-green-500/10 text-green-500 border-green-500/20" : "bg-zinc-800 text-zinc-400 border-zinc-700"}>
              {status.toUpperCase()}
            </Badge>
            <Button variant="outline" size="sm" onClick={initializeWhatsApp} disabled={status === "connected"}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Reconnect
            </Button>
          </div>
        </header>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="bg-zinc-900 border border-zinc-800 p-1 w-full md:w-auto overflow-x-auto flex-nowrap">
            <TabsTrigger value="status" className="data-[state=active]:bg-zinc-800"><QrCode className="w-4 h-4 mr-2" />Status</TabsTrigger>
            <TabsTrigger value="personality" className="data-[state=active]:bg-zinc-800"><User className="w-4 h-4 mr-2" />Personality</TabsTrigger>
            <TabsTrigger value="knowledge" className="data-[state=active]:bg-zinc-800"><Brain className="w-4 h-4 mr-2" />Knowledge & RAG</TabsTrigger>
            <TabsTrigger value="memory" className="data-[state=active]:bg-zinc-800"><Database className="w-4 h-4 mr-2" />Memory</TabsTrigger>
            <TabsTrigger value="fs" className="data-[state=active]:bg-zinc-800"><FolderTree className="w-4 h-4 mr-2" />File System</TabsTrigger>
            <TabsTrigger value="logs" className="data-[state=active]:bg-zinc-800"><Terminal className="w-4 h-4 mr-2" />Logs</TabsTrigger>
            <TabsTrigger value="settings" className="data-[state=active]:bg-zinc-800"><Settings className="w-4 h-4 mr-2" />Settings</TabsTrigger>
          </TabsList>

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              <TabsContent value="status" className="mt-0">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <Card className="bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>Connection Status</CardTitle>
                      <CardDescription>Scan the QR code to link your WhatsApp account.</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col items-center justify-center py-12">
                      {qrCode ? (
                        <div className="p-4 bg-white rounded-xl">
                          <img src={qrCode} alt="WhatsApp QR Code" className="w-64 h-64" />
                        </div>
                      ) : status === "connected" ? (
                        <div className="text-center space-y-4">
                          <div className="w-20 h-20 bg-green-500/10 rounded-full flex items-center justify-center mx-auto">
                            <Shield className="w-10 h-10 text-green-500" />
                          </div>
                          <p className="text-zinc-400">Your WhatsApp is securely connected.</p>
                        </div>
                      ) : (
                        <div className="text-center space-y-4">
                          <div className="w-20 h-20 bg-zinc-800 rounded-full flex items-center justify-center mx-auto animate-pulse">
                            <RefreshCw className="w-10 h-10 text-zinc-600" />
                          </div>
                          <p className="text-zinc-500">Waiting for initialization...</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card className="bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>Bot Statistics</CardTitle>
                      <CardDescription>Real-time activity overview.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="flex justify-between items-center p-3 bg-zinc-950 rounded-lg border border-zinc-800">
                        <span className="text-zinc-400">Messages Processed</span>
                        <span className="font-mono font-bold">1,284</span>
                      </div>
                      <div className="flex justify-between items-center p-3 bg-zinc-950 rounded-lg border border-zinc-800">
                        <span className="text-zinc-400">Active Conversations</span>
                        <span className="font-mono font-bold">12</span>
                      </div>
                      <div className="flex justify-between items-center p-3 bg-zinc-950 rounded-lg border border-zinc-800">
                        <span className="text-zinc-400">Uptime</span>
                        <span className="font-mono font-bold">4d 12h 30m</span>
                      </div>
                      <div className="flex justify-between items-center p-3 bg-zinc-950 rounded-lg border border-zinc-800">
                        <span className="text-zinc-400">Avg. Response Time</span>
                        <span className="font-mono font-bold">1.2s</span>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              <TabsContent value="personality" className="mt-0">
                <Card className="bg-zinc-900 border-zinc-800">
                  <CardHeader>
                    <CardTitle>Bot Personality</CardTitle>
                    <CardDescription>Define how your bot interacts with users.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="space-y-2">
                      <Label htmlFor="botName">Bot Name</Label>
                      <Input 
                        id="botName" 
                        value={settings.botName} 
                        onChange={(e) => setSettings({...settings, botName: e.target.value})}
                        className="bg-zinc-950 border-zinc-800"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="personality">System Prompt / Personality</Label>
                      <Textarea 
                        id="personality" 
                        rows={8}
                        value={settings.personality}
                        onChange={(e) => setSettings({...settings, personality: e.target.value})}
                        placeholder="Describe the bot's behavior, tone, and constraints..."
                        className="bg-zinc-950 border-zinc-800 resize-none"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="space-y-0.5">
                        <Label>Enable Long-term Memory</Label>
                        <p className="text-xs text-zinc-500">Bot will remember past interactions with users.</p>
                      </div>
                      <Switch 
                        checked={settings.useMemory} 
                        onCheckedChange={(checked) => setSettings({...settings, useMemory: checked})}
                      />
                    </div>
                    <Button onClick={saveSettings} className="w-full">Save Personality</Button>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="knowledge" className="mt-0">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <Card className="md:col-span-2 bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>Knowledge Base (RAG)</CardTitle>
                      <CardDescription>Upload documents to give your bot specific knowledge.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      <div className="border-2 border-dashed border-zinc-800 rounded-xl p-12 text-center space-y-4">
                        <div className="w-12 h-12 bg-zinc-800 rounded-full flex items-center justify-center mx-auto">
                          <Database className="w-6 h-6 text-zinc-400" />
                        </div>
                        <div>
                          <p className="text-sm font-medium">Click to upload or drag and drop</p>
                          <p className="text-xs text-zinc-500 mt-1">PDF, TXT, DOCX (Max 10MB)</p>
                        </div>
                        <Button variant="secondary" size="sm">Select Files</Button>
                      </div>

                      <div className="space-y-3">
                        <h4 className="text-sm font-medium">Active Documents</h4>
                        <div className="space-y-2">
                          {["Company_Policy.pdf", "Product_Catalog_2024.docx"].map((doc) => (
                            <div key={doc} className="flex items-center justify-between p-3 bg-zinc-950 rounded-lg border border-zinc-800">
                              <div className="flex items-center gap-3">
                                <Database className="w-4 h-4 text-zinc-500" />
                                <span className="text-sm">{doc}</span>
                              </div>
                              <Badge variant="secondary" className="text-[10px]">INDEXED</Badge>
                            </div>
                          ))}
                        </div>
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>RAG Settings</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      <div className="flex items-center justify-between">
                        <Label>Enable RAG</Label>
                        <Switch 
                          checked={settings.useRAG} 
                          onCheckedChange={(checked) => setSettings({...settings, useRAG: checked})}
                        />
                      </div>
                      <Separator className="bg-zinc-800" />
                      <div className="space-y-2">
                        <Label className="text-xs">Chunk Size</Label>
                        <Input type="number" defaultValue={500} className="bg-zinc-950 border-zinc-800 h-8 text-xs" />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs">Top K Results</Label>
                        <Input type="number" defaultValue={3} className="bg-zinc-950 border-zinc-800 h-8 text-xs" />
                      </div>
                      <div className="space-y-2">
                        <Label className="text-xs">Similarity Threshold</Label>
                        <Input type="number" defaultValue={0.7} step={0.1} className="bg-zinc-950 border-zinc-800 h-8 text-xs" />
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>

              <TabsContent value="fs" className="mt-0">
                <Card className="bg-zinc-900 border-zinc-800">
                  <CardHeader>
                    <CardTitle>File System Access</CardTitle>
                    <CardDescription>Manage local files and OrionDevCore integration.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="flex items-center gap-2 p-2 bg-zinc-950 rounded-lg border border-zinc-800 mb-4">
                      <Globe className="w-4 h-4 text-zinc-500" />
                      <span className="text-xs text-zinc-400">oriondevcore.com</span>
                      <Badge variant="outline" className="ml-auto text-[10px] border-green-500/20 text-green-500">CONNECTED</Badge>
                    </div>
                    
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                      <div className="md:col-span-1 space-y-2">
                        <h4 className="text-xs font-bold uppercase tracking-widest text-zinc-500 mb-4">Drives</h4>
                        <Button variant="ghost" className="w-full justify-start text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800">
                          <FolderTree className="w-4 h-4 mr-2" /> Local (C:)
                        </Button>
                        <Button variant="ghost" className="w-full justify-start text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800">
                          <FolderTree className="w-4 h-4 mr-2" /> Projects (D:)
                        </Button>
                        <Button variant="ghost" className="w-full justify-start text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800">
                          <Globe className="w-4 h-4 mr-2" /> Orion Cloud
                        </Button>
                      </div>
                      <div className="md:col-span-3">
                        <div className="bg-zinc-950 rounded-xl border border-zinc-800 overflow-hidden">
                          <div className="p-3 bg-zinc-900 border-bottom border-zinc-800 flex items-center justify-between">
                            <span className="text-xs font-mono text-zinc-500">C:\Users\Orion\Documents</span>
                            <div className="flex gap-2">
                              <Button variant="ghost" size="icon" className="h-6 w-6"><RefreshCw className="h-3 w-3" /></Button>
                            </div>
                          </div>
                          <ScrollArea className="h-[400px]">
                            <div className="p-2">
                              {[
                                { name: "projects", type: "dir" },
                                { name: "config.json", type: "file" },
                                { name: "bot_logs.txt", type: "file" },
                                { name: "training_data", type: "dir" },
                                { name: "readme.md", type: "file" }
                              ].map((item) => (
                                <div key={item.name} className="flex items-center gap-3 p-2 hover:bg-zinc-900 rounded-lg cursor-pointer transition-colors">
                                  {item.type === "dir" ? <FolderTree className="w-4 h-4 text-blue-400" /> : <Database className="w-4 h-4 text-zinc-500" />}
                                  <span className="text-sm">{item.name}</span>
                                </div>
                              ))}
                            </div>
                          </ScrollArea>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="logs" className="mt-0">
                <Card className="bg-zinc-900 border-zinc-800">
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <div>
                      <CardTitle>System Logs</CardTitle>
                      <CardDescription>Real-time activity and AI processing logs.</CardDescription>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setLogs([])}>Clear Logs</Button>
                  </CardHeader>
                  <CardContent>
                    <ScrollArea className="h-[500px] w-full rounded-md border border-zinc-800 bg-zinc-950 p-4">
                      <div className="space-y-2 font-mono text-xs">
                        {logs.length === 0 && <p className="text-zinc-600 italic">No logs yet...</p>}
                        {logs.map((log, i) => (
                          <div key={i} className={`flex gap-2 ${
                            log.type === 'error' ? 'text-red-400' : 
                            log.type === 'ai' ? 'text-blue-400' : 'text-zinc-400'
                          }`}>
                            <span className="opacity-30">[{new Date().toLocaleTimeString()}]</span>
                            <span className="flex-1 break-words">{log.msg}</span>
                          </div>
                        ))}
                        <div ref={logsEndRef} />
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="settings" className="mt-0">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <Card className="bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>API Configuration</CardTitle>
                      <CardDescription>Configure your LLM provider keys.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="openrouter">OpenRouter API Key</Label>
                        <Input 
                          id="openrouter" 
                          type="password"
                          value={settings.apiKeys.openrouter}
                          onChange={(e) => setSettings({...settings, apiKeys: {...settings.apiKeys, openrouter: e.target.value}})}
                          className="bg-zinc-950 border-zinc-800" 
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="openai">OpenAI API Key</Label>
                        <Input 
                          id="openai" 
                          type="password"
                          value={settings.apiKeys.openai}
                          onChange={(e) => setSettings({...settings, apiKeys: {...settings.apiKeys, openai: e.target.value}})}
                          className="bg-zinc-950 border-zinc-800" 
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="elevenlabs">ElevenLabs API Key</Label>
                        <Input 
                          id="elevenlabs" 
                          type="password"
                          value={settings.apiKeys.elevenlabs}
                          onChange={(e) => setSettings({...settings, apiKeys: {...settings.apiKeys, elevenlabs: e.target.value}})}
                          className="bg-zinc-950 border-zinc-800" 
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="github">GitHub PAT</Label>
                        <Input 
                          id="github" 
                          type="password"
                          value={settings.apiKeys.github}
                          onChange={(e) => setSettings({...settings, apiKeys: {...settings.apiKeys, github: e.target.value}})}
                          className="bg-zinc-950 border-zinc-800" 
                        />
                      </div>
                    </CardContent>
                  </Card>

                  <Card className="bg-zinc-900 border-zinc-800">
                    <CardHeader>
                      <CardTitle>Local Models & Providers</CardTitle>
                      <CardDescription>Connect to local instances or other providers.</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="space-y-2">
                        <Label htmlFor="lmstudio">LMStudio URL</Label>
                        <div className="flex gap-2">
                          <Input 
                            id="lmstudio" 
                            value={settings.localModels.lmstudio}
                            onChange={(e) => setSettings({...settings, localModels: {...settings.localModels, lmstudio: e.target.value}})}
                            className="bg-zinc-950 border-zinc-800" 
                          />
                          <Button variant="outline" size="icon"><Cpu className="w-4 h-4" /></Button>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="ollama">Ollama URL</Label>
                        <div className="flex gap-2">
                          <Input 
                            id="ollama" 
                            value={settings.localModels.ollama}
                            onChange={(e) => setSettings({...settings, localModels: {...settings.localModels, ollama: e.target.value}})}
                            className="bg-zinc-950 border-zinc-800" 
                          />
                          <Button variant="outline" size="icon"><Cpu className="w-4 h-4" /></Button>
                        </div>
                      </div>
                      <Separator className="bg-zinc-800 my-4" />
                      <div className="space-y-2">
                        <Label>Default Provider</Label>
                        <Select 
                          value={settings.defaultProvider} 
                          onValueChange={(val: LLMProvider) => setSettings({...settings, defaultProvider: val})}
                        >
                          <SelectTrigger className="bg-zinc-950 border-zinc-800">
                            <SelectValue placeholder="Select Provider" />
                          </SelectTrigger>
                          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
                            <SelectItem value="gemini">Gemini (Default)</SelectItem>
                            <SelectItem value="openrouter">OpenRouter</SelectItem>
                            <SelectItem value="openai">OpenAI</SelectItem>
                            <SelectItem value="lmstudio">LMStudio</SelectItem>
                            <SelectItem value="ollama">Ollama</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button onClick={saveSettings} className="w-full mt-4">Save All Settings</Button>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
            </motion.div>
          </AnimatePresence>
        </Tabs>
      </div>
      <Toaster theme="dark" position="bottom-right" />
    </div>
  );
}

