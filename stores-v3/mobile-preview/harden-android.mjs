import {readFile,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
export function hardenManifest(xml){
 // Fail closed on unexpected template, and remove Internet permission entirely.
 if(!/<application\b/.test(xml)||!/<manifest\b/.test(xml))throw Error('Invalid Android manifest');
 xml=xml.replace(/<uses-permission\b[^>]*android:name="android\.permission\.INTERNET"[^>]*\/\s*>/g,'');
 if(/android\.permission\.INTERNET/.test(xml))throw Error('Unexpected Internet permission declaration');
 for(const [key,value] of [['allowBackup','false'],['usesCleartextTraffic','false']]){
  xml=xml.replace(new RegExp('\\s+android:'+key+'="[^"]*"','g'),'');
  xml=xml.replace(/<application\b/,'<application android:'+key+'="'+value+'"');
 }
 return xml;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const manifest=resolve(dirname(fileURLToPath(import.meta.url)),'android/app/src/main/AndroidManifest.xml');
 await writeFile(manifest,hardenManifest(await readFile(manifest,'utf8')));
}
