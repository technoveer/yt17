
const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const jobs = {};

function valid(url) {
  return /youtube\.com|youtu\.be/.test(url || '');
}

function clean(name) {
  return (name || 'audio')
    .replace(/[^a-zA-Z0-9_\-. ]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0,80);
}

app.get('/api/health',(req,res)=>res.json({ok:true}));

// Start conversion and return job id
app.post('/api/convert', (req,res)=>{
  const url=req.body.url;
  const title=clean(req.body.title);

  if(!valid(url)) return res.status(400).json({error:'Invalid URL'});

  const id=crypto.randomBytes(8).toString('hex');
  const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'ytmp3-'));
  const outputTemplate=path.join(tmpDir,'%(title)s.%(ext)s');

  jobs[id]={progress:0,status:'starting',file:null};

  const args=[
    '--cookies','cookies.txt',
    '-f','ba/bestaudio/best',
    '-x',
    '--audio-format','mp3',
    '--audio-quality','0',
    '--no-playlist',
    '--newline',
    '--no-warnings',
    '-o',outputTemplate,
    url
  ];

  const ytdlp=spawn('yt-dlp',args);

  ytdlp.stderr.on('data',d=>{
    const text=d.toString();
    const m=text.match(/(\d+(?:\.\d+)?)%/);
    if(m){
      jobs[id].progress=Math.min(99,Math.round(parseFloat(m[1])));
      jobs[id].status='processing';
    }
  });

  ytdlp.on('close',code=>{
    const files=fs.readdirSync(tmpDir).filter(f=>f.endsWith('.mp3'));

    if(code!==0 || !files.length){
      jobs[id].status='error';
      jobs[id].error='Conversion failed';
      return;
    }

    jobs[id].progress=100;
    jobs[id].status='ready';
    jobs[id].file=path.join(tmpDir,files[0]);
    jobs[id].name=title+'.mp3';
  });

  res.json({jobId:id});
});

// Check progress
app.get('/api/status/:id',(req,res)=>{
  res.json(jobs[req.params.id] || {status:'not_found'});
});

// Download only after ready
app.get('/api/download/:id',(req,res)=>{
  const job=jobs[req.params.id];

  if(!job || job.status!=='ready')
    return res.status(400).json({error:'Not ready'});

  const stat=fs.statSync(job.file);

  res.writeHead(200,{
    'Content-Type':'audio/mpeg',
    'Content-Length':stat.size,
    'Content-Disposition':`attachment; filename="${job.name}"`
  });

  fs.createReadStream(job.file).pipe(res).on('close',()=>{
    try{fs.rmSync(path.dirname(job.file),{recursive:true,force:true});}catch(e){}
    delete jobs[req.params.id];
  });
});

app.listen(PORT,()=>console.log('Server running on',PORT));
