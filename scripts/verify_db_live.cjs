const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

// Extract DATABASE_URL from .env.local or .env
function getDbUrl() {
  for (const envFile of ['.env.local', '.env']) {
    const fullPath = path.join(__dirname, '..', envFile);
    if (fs.existsSync(fullPath)) {
      const lines = fs.readFileSync(fullPath, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('DATABASE_URL=')) {
          let val = trimmed.substring('DATABASE_URL='.length).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.substring(1, val.length - 1);
          }
          return val;
        }
      }
    }
  }
  return process.env.DATABASE_URL;
}

async function verify() {
  const dbUrl = getDbUrl();
  if (!dbUrl) {
    console.error('DATABASE_URL not found in environment or .env files.');
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 5000,
  });

  console.log('Connecting to database...');
  try {
    const client = await pool.connect();
    console.log('Connection successful!\n');

    // 1. Current user / connection role
    const whoRes = await client.query('SELECT current_user, session_user, current_database();');
    console.log('1. Connection Identity:', whoRes.rows[0]);

    // 2. Verify is_admin() and is_super_admin() function definitions
    const funcRes = await client.query(`
      SELECT routine_name, routine_definition 
      FROM information_schema.routines 
      WHERE routine_schema = 'public' 
        AND routine_name IN ('is_admin', 'is_super_admin');
    `);
    console.log('\n2. Security Functions (is_admin, is_super_admin):');
    funcRes.rows.forEach(r => {
      console.log(`- ${r.routine_name}:`);
      console.log(`  ${r.routine_definition.trim().replace(/\n/g, '\n  ')}`);
    });

    // 3. Verify Table RLS Status
    const rlsRes = await client.query(`
      SELECT tablename, rowsecurity 
      FROM pg_tables 
      WHERE schemaname = 'public' 
      ORDER BY tablename;
    `);
    console.log('\n3. Tables & RLS Status:');
    rlsRes.rows.forEach(r => {
      console.log(`- ${r.tablename}: RLS ${r.rowsecurity ? 'ENABLED' : 'DISABLED'}`);
    });

    // 4. Verify RLS Policies
    const polRes = await client.query(`
      SELECT tablename, policyname, cmd, qual, with_check 
      FROM pg_policies 
      WHERE schemaname = 'public' 
      ORDER BY tablename, policyname;
    `);
    console.log('\n4. Active RLS Policies:');
    polRes.rows.forEach(r => {
      console.log(`- [${r.tablename}] "${r.policyname}" (${r.cmd}): USING (${r.qual}) ${r.with_check ? 'WITH CHECK (' + r.with_check + ')' : ''}`);
    });

    // 5. Verify Database Roles (aadhya_app, aadhya_app_user, postgres, etc.)
    const rolesRes = await client.query(`
      SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls 
      FROM pg_roles 
      WHERE rolname IN ('aadhya_app', 'aadhya_app_user', 'postgres', 'anon', 'authenticated', 'service_role')
      ORDER BY rolname;
    `);
    console.log('\n5. Roles & Attributes:');
    console.table(rolesRes.rows);

    // 6. Verify Grants to aadhya_app
    const grantRes = await client.query(`
      SELECT table_name, privilege_type 
      FROM information_schema.role_table_grants 
      WHERE grantee IN ('aadhya_app', 'aadhya_app_user')
        AND table_schema = 'public'
      ORDER BY table_name, privilege_type;
    `);
    console.log('\n6. Grants for aadhya_app / aadhya_app_user:');
    if (grantRes.rows.length === 0) {
      console.log('No direct table grants found for aadhya_app or aadhya_app_user in information_schema.');
    } else {
      console.table(grantRes.rows);
    }

    client.release();
    await pool.end();
  } catch (err) {
    console.error('Database connection / verification error:', err.message);
    await pool.end();
  }
}

verify();
