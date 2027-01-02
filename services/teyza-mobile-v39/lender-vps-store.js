'use strict';
// Document store for the VPS. Keeps the existing doc()/collection()/transaction
// calls and saves each document as JSON in PostgreSQL.
function createLenderStore(pool){
  const snap=(path,row)=>({exists:!!row,id:path.split('/').pop(),ref:doc(path),data:()=>row?structuredClone(row.data):undefined});
  async function read(path,client=pool){
    const result=await client.query('SELECT data FROM teyza_lender.documents WHERE path=$1',[path]);
    return result.rows[0]||null;
  }
  function doc(path){
    return {
      path,
      async get(){return snap(path,await read(path));},
      async set(value,options){
        if(options?.merge){
          await pool.query(`INSERT INTO teyza_lender.documents(path,data,updated_at) VALUES($1,$2::jsonb,now())
            ON CONFLICT(path) DO UPDATE SET data=teyza_lender.documents.data||EXCLUDED.data,updated_at=now()`,[path,JSON.stringify(value)]);
          return;
        }
        await pool.query(`INSERT INTO teyza_lender.documents(path,data,updated_at) VALUES($1,$2::jsonb,now())
          ON CONFLICT(path) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`,[path,JSON.stringify(value)]);
      },
      async create(value){
        try{
          await pool.query('INSERT INTO teyza_lender.documents(path,data,updated_at) VALUES($1,$2::jsonb,now())',[path,JSON.stringify(value)]);
        }catch(error){
          if(error.code==='23505')throw Object.assign(new Error('Document already exists.'),{status:409});
          throw error;
        }
      },
      async update(value){
        const result=await pool.query('UPDATE teyza_lender.documents SET data=data||$2::jsonb,updated_at=now() WHERE path=$1',[path,JSON.stringify(value)]);
        if(result.rowCount!==1)throw Object.assign(new Error('Document missing.'),{status:404});
      },
      collection(name){return collection(path+'/'+name);}
    };
  }
  function collection(path){
    const filters=[];
    const query={
      doc(id){return doc(path+'/'+id);},
      where(field,op,wanted){filters.push([field,op,wanted]);return query;},
      orderBy(){return query;},
      limit(count){query._limit=count;return query;},
      async get(){
        const result=await pool.query('SELECT path,data FROM teyza_lender.documents WHERE path LIKE $1 AND path NOT LIKE $2',[path+'/%',path+'/%/%']);
        const docs=result.rows.filter(row=>filters.every(([field,op,wanted])=>op==='=='?row.data[field]===wanted:true))
          .slice(0,query._limit||500)
          .map(row=>snap(row.path,row));
        return {docs};
      }
    };
    return query;
  }
  async function runTransaction(fn){
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const tx={
        async get(ref){
          const result=await client.query('SELECT data FROM teyza_lender.documents WHERE path=$1 FOR UPDATE',[ref.path]);
          return snap(ref.path,result.rows[0]||null);
        },
        set(ref,value){
          return client.query(`INSERT INTO teyza_lender.documents(path,data,updated_at) VALUES($1,$2::jsonb,now())
            ON CONFLICT(path) DO UPDATE SET data=EXCLUDED.data,updated_at=now()`,[ref.path,JSON.stringify(value)]);
        },
        update(ref,value){
          return client.query('UPDATE teyza_lender.documents SET data=data||$2::jsonb,updated_at=now() WHERE path=$1',[ref.path,JSON.stringify(value)]);
        },
        create(ref,value){
          return client.query('INSERT INTO teyza_lender.documents(path,data,updated_at) VALUES($1,$2::jsonb,now())',[ref.path,JSON.stringify(value)]);
        }
      };
      const result=await fn(tx);
      await client.query('COMMIT');
      return result;
    }catch(error){
      await client.query('ROLLBACK');
      throw error;
    }finally{client.release();}
  }
  return {doc,collection,runTransaction};
}
module.exports={createLenderStore};
