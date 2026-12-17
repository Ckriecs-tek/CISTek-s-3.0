import os
import sys
import json
import time
import threading
import shutil
import random
import string
import hmac
import base64
import struct
import hashlib
from flask import Flask, render_template, request, session, redirect, url_for, jsonify, make_response
from flask_socketio import SocketIO, emit, join_room
from datetime import datetime, timedelta
from werkzeug.utils import secure_filename
import webview

app = Flask(__name__)
app.config['SECRET_KEY'] = 'erp_multi_company_cistek_2026'
app.config['MAX_CONTENT_LENGTH'] = 1000 * 1024 * 1024 

socketio = SocketIO(app, cors_allowed_origins="*")

if getattr(sys, 'frozen', False):
    BASE_DIR = os.path.dirname(sys.executable)
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# SE AÑADIÓ LA CARPETA static/fondos
FOLDERS = ["companies", "companies/master/config", "static/uploads", "static/fonts", "static/logos", "static/tonos", "static/fondos", "templates", "backups"]
for f in FOLDERS:
    os.makedirs(os.path.join(BASE_DIR, f), exist_ok=True)

R_COMPANIES_INDEX = os.path.join(BASE_DIR, "companies/empresas_master.json")
R_KEYS_DB = os.path.join(BASE_DIR, "companies/master/config/keys.json")
R_HELPDESK = os.path.join(BASE_DIR, "companies/master/config/helpdesk.json")

sesiones_activas = {}
usuarios_en_break = {}

def get_company_dir():
    comp_id = session.get('empresa_id', 'master')
    cdir = os.path.join(BASE_DIR, f"companies/{comp_id}")
    os.makedirs(cdir, exist_ok=True)
    os.makedirs(os.path.join(cdir, "users"), exist_ok=True)
    os.makedirs(os.path.join(cdir, "config"), exist_ok=True)
    os.makedirs(os.path.join(cdir, "chat_logs"), exist_ok=True)
    os.makedirs(os.path.join(cdir, "scheduled"), exist_ok=True)
    os.makedirs(os.path.join(cdir, "logs"), exist_ok=True)
    return cdir

def get_db_path(filename):
    return os.path.join(get_company_dir(), filename)

def load_db(path, default=None):
    if default is None:
        if "sistema.json" in path or "menu_dia.json" in path: default = {}
        else: default = []
    if not os.path.exists(path) or os.stat(path).st_size == 0: return default
    try:
        with open(path, "r", encoding="utf-8") as f: return json.load(f)
    except: return default

def save_db(path, data):
    with open(path, "w", encoding="utf-8") as f: json.dump(data, f, indent=4, ensure_ascii=False)

def get_dir_size(path):
    total = 0
    if not os.path.exists(path): return 0
    for dirpath, dirnames, filenames in os.walk(path):
        for f in filenames:
            fp = os.path.join(dirpath, f)
            if not os.path.islink(fp): total += os.path.getsize(fp)
    return total

def registrar_auditoria(usuario, accion, detalle):
    audit_path = get_db_path("logs/auditoria.json")
    audit = load_db(audit_path)
    audit.append({"fecha_hora": datetime.now().strftime("%Y-%m-%d %I:%M:%S %p"), "usuario": usuario, "accion": accion, "detalle": detalle})
    save_db(audit_path, audit)
    socketio.emit('actualizar_auditoria', audit, room=session.get('empresa_id', 'master'))

master_index = load_db(R_COMPANIES_INDEX, [])
master_exists = False
for emp in master_index:
    if emp.get('id') == 'master':
        emp['correo'] = 'cisteksistem@gmail.com'
        emp['password'] = 'admin'
        if 'almacenaje' not in emp: emp['almacenaje'] = 0
        if 'vencimiento' not in emp: emp['vencimiento'] = '2099-12-31'
        master_exists = True
        break

if not master_exists:
    master_index.append({"id": "master", "nombre": "CISTek Global (Admin)", "rfc": "CIS123456KAA", "correo": "cisteksistem@gmail.com", "password": "admin", "status": "activo", "almacenaje": 0, "vencimiento": "2099-12-31", "modulos": {"archivos": True, "punto_venta": True, "restaurante": True, "contabilidad": True, "configuracion": True}})
    save_db(R_COMPANIES_INDEX, master_index)

master_dir = os.path.join(BASE_DIR, "companies/master")
os.makedirs(os.path.join(master_dir, "users"), exist_ok=True)
os.makedirs(os.path.join(master_dir, "config"), exist_ok=True)
master_admin_path = os.path.join(master_dir, "users/Ivan Solis.json")

if not os.path.exists(master_admin_path):
    with open(master_admin_path, "w", encoding="utf-8") as f:
        json.dump({"nombre": "Ivan Solis", "password": "admin", "role": "creador", "status": "activo", "modulos": {"archivos": True, "punto_venta": True, "contabilidad": True, "configuracion": True, "restaurante": True}, "notas": [], "prefs": {}}, f, indent=4)

if not os.path.exists(R_KEYS_DB): save_db(R_KEYS_DB, [])
if not os.path.exists(R_HELPDESK): save_db(R_HELPDESK, [])

def background_tasks():
    last_clean_date = None
    while True:
        socketio.sleep(15)
        try:
            now_obj = datetime.now()
            current_time = now_obj.strftime("%H:%M")
            current_date = now_obj.strftime("%Y-%m-%d")
            companies = load_db(R_COMPANIES_INDEX, [])
            
            for c in companies:
                c_id = c.get('id')
                alert_path = os.path.join(BASE_DIR, f"companies/{c_id}/config/alertas.json")
                sys_path = os.path.join(BASE_DIR, f"companies/{c_id}/config/sistema.json")
                
                if os.path.exists(alert_path):
                    alerts = load_db(alert_path)
                    sys_cfg = load_db(sys_path, {})
                    hora_limpieza = sys_cfg.get('hora_limpieza', '23:59')
                    if current_time == hora_limpieza and last_clean_date != current_date:
                        modificado = False
                        for a in alerts:
                            if a.get('atendido') and not a.get('oculta_dashboard'):
                                a['oculta_dashboard'] = True; modificado = True
                        if modificado:
                            save_db(alert_path, alerts)
                            socketio.emit('actualizar_alertas', alerts, room=c_id)
                
                alm_path = os.path.join(BASE_DIR, f"companies/{c_id}/config/almacen.json")
                if os.path.exists(alm_path):
                    alm = load_db(alm_path)
                    mod_alm = False
                    for folder in alm:
                        archivos_vivos = []
                        for a in folder.get('archivos', []):
                            exp_str = a.get('fecha_expiracion')
                            if exp_str:
                                exp_date = datetime.strptime(exp_str, "%Y-%m-%d %H:%M:%S")
                                if now_obj > exp_date:
                                    mod_alm = True
                                    fp = os.path.join(BASE_DIR, "static/uploads", a.get('filename'))
                                    if os.path.exists(fp): os.remove(fp)
                                    continue
                            archivos_vivos.append(a)
                        folder['archivos'] = archivos_vivos
                    if mod_alm:
                        save_db(alm_path, alm)
                        socketio.emit('actualizar_almacen_global', alm, room=c_id)

            if current_time == '23:59': last_clean_date = current_date
        except: pass

socketio.start_background_task(background_tasks)

def get_usr_data():
    if 'usuario' in session:
        usr_dir = os.path.join(get_company_dir(), "users")
        return load_db(os.path.join(usr_dir, f"{session['usuario']}.json"), {})
    return {}

@app.route('/')
def index():
    if 'usuario' not in session: return redirect(url_for('login_page'))
    sys_path = get_db_path("config/sistema.json")
    return render_template('dashboard.html', usuario=session['usuario'], role=session['role'], sys=load_db(sys_path, {}), me=get_usr_data(), empresa_nombre=session.get('empresa_nombre', 'CISTek'), empresa_correo=session.get('empresa_correo'), empresa_id=session.get('empresa_id'))

@app.route('/inicio')
def modulo_inicio(): return render_template('inicio.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data(), empresa_correo=session.get('empresa_correo'), empresa_id=session.get('empresa_id'))

@app.route('/usuario')
def modulo_usuario(): return render_template('usuario.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/punto_venta')
def modulo_pdv(): return render_template('punto_venta.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/admin')
def modulo_admin():
    if session.get('empresa_id') != 'master' and session.get('role') not in ['admin', 'creador']: return "Acceso Denegado."
    empresas = load_db(R_COMPANIES_INDEX, [])
    emp_obj = next((e for e in empresas if e['id'] == session.get('empresa_id', 'master')), {})
    vencimiento = emp_obj.get('vencimiento', '2099-12-31')
    return render_template('admin.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data(), empresas_master=empresas, empresa_id=session.get('empresa_id', 'master'), empresa_correo=session.get('empresa_correo'), vencimiento=vencimiento)

@app.route('/calendario')
def modulo_calendario(): return render_template('calendario.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/archivos')
def modulo_archivos(): return render_template('archivos.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/contabilidad')
def modulo_contabilidad():
    if session.get('role') not in ['admin', 'creador']: return "Acceso Denegado."
    return render_template('contabilidad.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/restaurante')
def modulo_restaurante(): return render_template('restaurante.html', usuario=session.get('usuario'), role=session.get('role'), sys=load_db(get_db_path("config/sistema.json"), {}), me=get_usr_data())

@app.route('/login', methods=['GET', 'POST'])
def login_page():
    empresas = load_db(R_COMPANIES_INDEX, [])
    sys_data = {}
    if session.get('empresa_id'): sys_data = load_db(os.path.join(BASE_DIR, f"companies/{session['empresa_id']}/config/sistema.json"), {})
    else: sys_data = load_db(os.path.join(BASE_DIR, "companies/master/config/sistema.json"), {})
    
    if request.method == 'POST':
        action = request.form.get('action')
        if action == 'login_empresa':
            correo = request.form.get('correo', '').strip().lower()
            password = request.form.get('empresa_password', '').strip()
            emp_obj = next((e for e in empresas if e.get('correo', '').lower() == correo and e.get('password') == password), None)
            if not emp_obj and correo == 'cisteksistem@gmail.com' and password == 'admin': emp_obj = next((e for e in empresas if e.get('id') == 'master'), None)
            if emp_obj:
                ven = emp_obj.get('vencimiento', '2099-12-31')
                if ven and ven < datetime.now().strftime("%Y-%m-%d"): return render_template('login.html', sys=sys_data, error="Prueba terminada o Licencia Expirada.", step=4)
                session['empresa_id'] = emp_obj['id']
                session['empresa_nombre'] = emp_obj['nombre']
                session['empresa_correo'] = emp_obj.get('correo', '')
                session['empresa_modulos'] = emp_obj.get('modulos', {})
                usr_dir = os.path.join(BASE_DIR, f"companies/{emp_obj['id']}/users"); os.makedirs(usr_dir, exist_ok=True)
                if not [f for f in os.listdir(usr_dir) if f.endswith('.json')]: return render_template('login.html', sys=sys_data, step=5)
                return redirect(url_for('login_page'))
            else: return render_template('login.html', sys=sys_data, error="Correo o contraseña incorrectos.", step=1)
        elif action == 'registro_empresa':
            nombre = request.form.get('reg_nombre', '').strip(); correo = request.form.get('reg_correo', '').strip().lower(); password = request.form.get('reg_password', '').strip()
            if not nombre or not correo or not password: return render_template('login.html', sys=sys_data, error="Faltan datos.", step=3)
            if any(e.get('correo') == correo for e in empresas): return render_template('login.html', sys=sys_data, error="El correo ya está en uso.", step=3)
            new_id = "emp_" + str(int(time.time())); venc = (datetime.now() + timedelta(days=15)).strftime("%Y-%m-%d")
            empresas.append({"id": new_id, "nombre": nombre, "rfc": "Pendiente", "correo": correo, "password": password, "almacenaje": 0, "vencimiento": venc, "status": "activo", "modulos": {"archivos": True, "punto_venta": True, "restaurante": True, "contabilidad": True, "configuracion": True}})
            save_db(R_COMPANIES_INDEX, empresas)
            c_dir = os.path.join(BASE_DIR, f"companies/{new_id}/users"); os.makedirs(c_dir, exist_ok=True)
            return render_template('login.html', sys=sys_data, success="¡Registro exitoso! Conéctate para inicializar el sistema.", step=1)
        elif action == 'crear_primer_admin':
            emp_id = session.get('empresa_id'); admin_nom = request.form.get('reg_admin', '').strip(); password = request.form.get('reg_password', '').strip()
            usr_dir = os.path.join(BASE_DIR, f"companies/{emp_id}/users")
            save_db(os.path.join(usr_dir, f"{admin_nom}.json"), {"nombre": admin_nom, "password": password, "role": "admin", "status": "activo", "modulos": {"archivos": True, "punto_venta": True, "restaurante": True, "contabilidad": True, "configuracion": True}, "notas": [], "prefs": {}})
            return render_template('login.html', sys=sys_data, success="Primer usuario creado. Inicia sesión.", step=2)
        elif action == 'renovar_licencia':
            correo = request.form.get('ren_correo').strip().lower(); key = request.form.get('ren_key').strip().upper()
            keys_db = load_db(R_KEYS_DB, []); valid_key = next((k for k in keys_db if k['key'] == key and k['correo'] == correo), None)
            if valid_key:
                emp_obj = next((e for e in empresas if e.get('correo') == correo), None)
                if emp_obj:
                    try: current_venc = datetime.strptime(emp_obj.get('vencimiento', datetime.now().strftime("%Y-%m-%d")), "%Y-%m-%d")
                    except: current_venc = datetime.now()
                    if current_venc < datetime.now(): current_venc = datetime.now()
                    emp_obj['vencimiento'] = (current_venc + timedelta(days=30 * int(valid_key.get('meses', 1)))).strftime("%Y-%m-%d")
                    save_db(R_COMPANIES_INDEX, empresas); keys_db.remove(valid_key); save_db(R_KEYS_DB, keys_db)
                    return render_template('login.html', sys=sys_data, success=f"¡Licencia renovada hasta {emp_obj['vencimiento']}.", step=1)
                else: return render_template('login.html', sys=sys_data, error="Empresa no encontrada.", step=4)
            else: return render_template('login.html', sys=sys_data, error="Key inválida.", step=4)
        elif action == 'login_usuario':
            u_input = request.form.get('nombre', '').strip(); p = request.form.get('password', '').strip()
            emp_id = session.get('empresa_id'); usr_dir = os.path.join(BASE_DIR, f"companies/{emp_id}/users")
            real_u = u_input
            if os.path.exists(usr_dir):
                for f in os.listdir(usr_dir):
                    if f.lower() == u_input.lower() + '.json': real_u = f[:-5]; break
            path = os.path.join(usr_dir, f"{real_u}.json")
            if os.path.exists(path):
                data = load_db(path, {})
                if data.get('password') == p or (emp_id == 'master' and u_input == 'Ivan Solis' and p == 'CIST911231FBA'):
                    session['usuario'] = real_u; session['role'] = data.get('role', 'user'); return redirect(url_for('index'))
            return render_template('login.html', sys=sys_data, error="Usuario/Contraseña incorrectos.", step=2)

    return render_template('login.html', sys=sys_data, step=2 if session.get('empresa_id') else 1)

@app.route('/logout_usuario')
def logout_usuario(): session.pop('usuario', None); session.pop('role', None); return redirect(url_for('login_page'))

@app.route('/logout_empresa')
def logout_empresa(): session.clear(); return redirect(url_for('login_page'))

@app.route('/upload_vacuna', methods=['POST'])
def upload_vacuna():
    if session.get('empresa_correo') != 'cisteksistem@gmail.com': return jsonify({"error": "No Autorizado"}), 403
    if 'file' in request.files:
        file = request.files['file']; target = request.form.get('target', '')
        if file.filename.endswith('.py') and target == 'app':
            backup_path = os.path.join(BASE_DIR, f"backups/app_backup_{int(time.time())}.py")
            if os.path.exists(os.path.join(BASE_DIR, "app.py")): shutil.copy2(os.path.join(BASE_DIR, "app.py"), backup_path)
            file.save(os.path.join(BASE_DIR, "app.py"))
            return jsonify({"success": "Sistema Core inyectado. El servidor se reiniciará."})
        elif file.filename.endswith('.html') and target.startswith('tpl_'):
            template_name = target.split('tpl_')[1] + ".html"
            backup_path = os.path.join(BASE_DIR, f"backups/{template_name}_backup_{int(time.time())}.html")
            dest_path = os.path.join(BASE_DIR, f"templates/{template_name}")
            if os.path.exists(dest_path): shutil.copy2(dest_path, backup_path)
            file.save(dest_path)
            return jsonify({"success": f"Plantilla {template_name} inyectada."})
    return jsonify({"error": "Archivo o Target inválido."}), 400

def validate_storage(file_size):
    comp_id = session.get('empresa_id', 'master')
    empresas = load_db(R_COMPANIES_INDEX, [])
    emp_obj = next((e for e in empresas if e['id'] == comp_id), {})
    limite_mb = float(emp_obj.get('almacenaje', 0))
    if limite_mb > 0:
        current_size = get_dir_size(get_company_dir())
        if (current_size + file_size) > (limite_mb * 1024 * 1024): return False
    return True

@app.route('/upload_file', methods=['POST'])
def upload_file():
    if 'file' in request.files:
        file = request.files['file']; file.seek(0, os.SEEK_END); size_bytes = file.tell(); file.seek(0)
        if not validate_storage(size_bytes): return jsonify({"error": "Límite excedido."}), 413
        tipo = request.form.get('tipo', '')
        filename = secure_filename(f"{int(time.time())}_{file.filename}")
        
        # DIRIGIR A CARPETA CORRECTA, INCLUYENDO FONDOS DE TEMPORADA
        if tipo == 'audio': folder = 'static/tonos'
        elif tipo == 'logo': folder = 'static/logos'
        elif tipo == 'fondo': folder = 'static/fondos'
        else: folder = 'static/uploads'
            
        file.save(os.path.join(BASE_DIR, folder, filename))
        return jsonify({"filename": filename})
    return jsonify({"error": "Error"}), 400

@app.route('/upload_voice_note', methods=['POST'])
def upload_voice_note():
    if 'audio_data' in request.files:
        file = request.files['audio_data']; file.seek(0, os.SEEK_END); size_bytes = file.tell(); file.seek(0)
        if not validate_storage(size_bytes): return jsonify({"error": "Espacio insuficiente."}), 413
        filename = secure_filename(f"voice_{int(time.time())}.webm")
        file.save(os.path.join(BASE_DIR, 'static/uploads', filename))
        return jsonify({"filename": filename})
    return jsonify({"error": "Error"}), 400

@app.route('/upload_rest_camera', methods=['POST'])
def upload_rest_camera():
    try:
        data = request.get_json(); img_data = data.get('image', ''); prod_code = data.get('codigo', 'platillo')
        if img_data.startswith('data:image'):
            header, encoded = img_data.split(",", 1); decoded = base64.b64decode(encoded)
            if not validate_storage(len(decoded)): return jsonify({"error": "Límite excedido."}), 413
            filename = f"prod_{prod_code}_{int(time.time())}.jpg"; filepath = os.path.join(BASE_DIR, "static/uploads", filename)
            with open(filepath, "wb") as f: f.write(decoded)
            inv_path = get_db_path("config/inventario.json"); inv = load_db(inv_path)
            for p in inv:
                if p.get('codigo') == prod_code:
                    if 'fotos' not in p or not p['fotos']: p['fotos'] = []
                    p['fotos'].append(filename); break
            save_db(inv_path, inv); socketio.emit('actualizar_inventario', inv, room=session.get('empresa_id', 'master'))
            return jsonify({"filename": filename})
    except Exception as e: return jsonify({"error": str(e)}), 400
    return jsonify({"error": "Formato inválido"}), 400

@socketio.on('join')
def on_join(data):
    global sesiones_activas
    usr_socket = data.get('nombre_equipo'); real_user = session.get('usuario'); emp_id = session.get('empresa_id', 'master')
    
    if usr_socket and real_user:
        join_room(emp_id); join_room(f"{emp_id}_{usr_socket}"); join_room(f"{emp_id}_GENERAL"); join_room(f"{emp_id}_{real_user}")
        if not usr_socket.startswith('Terminal_'): sesiones_activas[f"{emp_id}_{real_user}"] = request.sid
            
        usr_dir = os.path.join(get_company_dir(), "users")
        usrs_db = [load_db(os.path.join(usr_dir, f)) for f in os.listdir(usr_dir) if f.endswith('.json')] if os.path.exists(usr_dir) else []
            
        cls = load_db(get_db_path("config/clientes.json"))
        nombres_clientes = [c.get('nombre') for c in cls]
        modificado_cls = False
        for u in usrs_db:
            nom_u = u.get('nombre')
            if nom_u and nom_u not in nombres_clientes:
                cls.append({"clave": f"EMP-{int(time.time())}-{nom_u[:3].upper()}", "nombre": nom_u, "alias": "Empleado Interno", "correos": [], "telefonos": [], "domicilios": [], "num_precio": 1, "limite_credito": 5000, "dias_credito": 30}); nombres_clientes.append(nom_u); modificado_cls = True
        if modificado_cls: save_db(get_db_path("config/clientes.json"), cls)
            
        usr_data = load_db(os.path.join(usr_dir, f"{real_user}.json"), {})
        
        h_chat = load_db(get_db_path("chat_logs/memoria.json")); h_chat_filtrado = [c for c in h_chat if real_user not in c.get('oculto_para', [])]
        chat_sidebar = []; seen_convos = set(); no_leidos = {}
        for m in reversed(h_chat_filtrado):
            convo = 'GENERAL' if m.get('destino') == 'GENERAL' else (m.get('destino') if m.get('emisor') == real_user else m.get('emisor'))
            if convo not in seen_convos: chat_sidebar.append(m); seen_convos.add(convo)
            if m.get('emisor') != real_user and not m.get('leido'): no_leidos[convo] = no_leidos.get(convo, 0) + 1
        chat_sidebar.reverse()
        
        emit('init_data', {
            'alertas': load_db(get_db_path("config/alertas.json")), 'chat_sidebar': chat_sidebar, 'no_leidos': no_leidos,
            'botones': load_db(get_db_path("config/botones.json")), 'tareas_cal': load_db(get_db_path("scheduled/prog.json")), 
            'usuarios': [u.get('nombre') for u in usrs_db if u.get('role') != 'baja'], 'sys': load_db(get_db_path("config/sistema.json")), 'me': usr_data, 'almacen': load_db(get_db_path("config/almacen.json")),
            'auditoria': load_db(get_db_path("logs/auditoria.json")), 'clientes': cls, 'proveedores': load_db(get_db_path("config/proveedores.json")), 'compras': load_db(get_db_path("config/compras.json")), 
            'caja': load_db(get_db_path("logs/caja.json")), 'breaks_usuarios': usuarios_en_break, 'contabilidad': load_db(get_db_path("logs/contabilidad.json")), 
            'cuentas_emp': load_db(get_db_path("logs/cuentas_empleados.json")), 'cuentas_clientes': load_db(get_db_path("logs/cuentas_clientes.json")), 'cotizaciones': load_db(get_db_path("logs/cotizaciones.json")),
            'pedidos_restaurante': load_db(get_db_path("logs/restaurante_pedidos.json")), 'mesas_restaurante': load_db(get_db_path("logs/restaurante_mesas.json")), 'menu_dia': load_db(get_db_path("config/menu_dia.json"), {}), 'historial_restaurante': load_db(get_db_path("logs/restaurante_historial.json")),
            'helpdesk': load_db(R_HELPDESK), 'tonos': [f for f in os.listdir(os.path.join(BASE_DIR, 'static/tonos')) if f.endswith(('.mp3', '.wav', '.ogg'))]
        })
        online_this_emp = [k.split(f"{emp_id}_")[1] for k in sesiones_activas.keys() if k.startswith(f"{emp_id}_")]
        socketio.emit('personal_online', online_this_emp, room=emp_id)

@socketio.on('disconnect')
def on_disconnect():
    global sesiones_activas; emp_id = session.get('empresa_id', 'master'); real_user = session.get('usuario')
    k_key = f"{emp_id}_{real_user}"
    if k_key in sesiones_activas: sesiones_activas.pop(k_key, None)
    online_this_emp = [k.split(f"{emp_id}_")[1] for k in sesiones_activas.keys() if k.startswith(f"{emp_id}_")]
    socketio.emit('personal_online', online_this_emp, room=emp_id)

@socketio.on('solicitar_soporte_cistek')
def solicitar_soporte_cistek(data):
    emp_nom = session.get('empresa_nombre'); usr = session.get('usuario'); hd_db = load_db(R_HELPDESK)
    ticket = {"id": str(int(time.time())), "empresa": emp_nom, "usuario": usr, "asunto": data.get('asunto'), "fecha_hora": datetime.now().strftime("%Y-%m-%d %I:%M %p"), "estado": "Abierto", "atendido_por": None}
    hd_db.append(ticket); save_db(R_HELPDESK, hd_db); socketio.emit('actualizar_helpdesk', hd_db, room='master')

@socketio.on('aceptar_ticket_soporte')
def aceptar_ticket_soporte(data):
    if session.get('empresa_id') == 'master':
        hd_db = load_db(R_HELPDESK)
        for t in hd_db:
            if t['id'] == data.get('id'): t['estado'] = 'En Proceso'; t['atendido_por'] = session.get('usuario'); break
        save_db(R_HELPDESK, hd_db); socketio.emit('actualizar_helpdesk', hd_db, room='master')

@socketio.on('cerrar_ticket_soporte')
def cerrar_ticket_soporte(data):
    hd_db = load_db(R_HELPDESK)
    for t in hd_db:
        if t['id'] == data.get('id'): t['estado'] = 'Resuelto'; t['fecha_cierre'] = datetime.now().strftime("%Y-%m-%d %I:%M %p"); break
    save_db(R_HELPDESK, hd_db); socketio.emit('actualizar_helpdesk', hd_db, room='master')

@socketio.on('get_empresas_master')
def get_empresas_master():
    if session.get('empresa_id') == 'master': emit('lista_empresas_actualizada', load_db(R_COMPANIES_INDEX, []))

@socketio.on('generar_key_licencia')
def generar_key_licencia(data):
    if session.get('empresa_id') == 'master':
        correo = data.get('correo').strip().lower(); meses = int(data.get('meses', 1))
        key = '-'.join([''.join(random.choices(string.ascii_uppercase + string.digits, k=4)) for _ in range(6)])
        keys_db = load_db(R_KEYS_DB, []); keys_db.append({"key": key, "correo": correo, "meses": meses, "fecha_generacion": datetime.now().strftime("%Y-%m-%d %H:%M:%S")})
        save_db(R_KEYS_DB, keys_db); emit('key_generada', {'key': key}, to=request.sid)

@socketio.on('guardar_empresa_master')
def guardar_empresa_master(data):
    if session.get('empresa_id') == 'master':
        index_emp = load_db(R_COMPANIES_INDEX, []); emp_id = data.get('id'); correo_nuevo = data.get('correo', '').strip().lower(); is_new = False
        if not emp_id: emp_id = "emp_" + str(int(time.time())); is_new = True
        if is_new:
            if any(e.get('correo', '').lower() == correo_nuevo for e in index_emp): return emit('alerta_admin', {'msg': 'Error: El correo ingresado ya pertenece a una empresa registrada.'}, to=request.sid)
        else:
            if any(e.get('correo', '').lower() == correo_nuevo and str(e.get('id')) != str(emp_id) for e in index_emp): return emit('alerta_admin', {'msg': 'Error: El correo ingresado está siendo usado por otra empresa.'}, to=request.sid)
        emp_obj = {"id": emp_id, "nombre": data.get('nombre'), "rfc": data.get('rfc'), "correo": correo_nuevo, "password": data.get('password'), "almacenaje": float(data.get('almacenaje', 0)), "vencimiento": data.get('vencimiento', '2099-12-31'), "modulos": data.get('modulos', {}), "status": "activo"}
        if is_new: index_emp.append(emp_obj)
        else:
            for idx, e in enumerate(index_emp):
                if e['id'] == emp_id: index_emp[idx] = emp_obj; break
        save_db(R_COMPANIES_INDEX, index_emp)
        if is_new: c_dir = os.path.join(BASE_DIR, f"companies/{emp_id}/users"); os.makedirs(c_dir, exist_ok=True)
        socketio.emit('lista_empresas_actualizada', index_emp, room=request.sid); emit('empresa_guardada_exito', {'msg': 'Empresa configurada exitosamente.'}, to=request.sid)

@socketio.on('renovar_licencia_interna')
def renovar_licencia_interna(data):
    empresas = load_db(R_COMPANIES_INDEX, []); comp_id = session.get('empresa_id')
    emp_obj = next((e for e in empresas if e['id'] == comp_id), None)
    if not emp_obj: return emit('error_licencia', {'msg': "Error: Empresa no encontrada."}, to=request.sid)
    correo = emp_obj.get('correo', '').lower(); key = data.get('key', '').strip().upper()
    keys_db = load_db(R_KEYS_DB, []); valid_key = next((k for k in keys_db if k['key'] == key and k['correo'] == correo), None)
    if valid_key:
        try: current_venc = datetime.strptime(emp_obj.get('vencimiento', datetime.now().strftime("%Y-%m-%d")), "%Y-%m-%d")
        except: current_venc = datetime.now()
        if current_venc < datetime.now(): current_venc = datetime.now()
        meses = int(valid_key.get('meses', 1))
        emp_obj['vencimiento'] = (current_venc + timedelta(days=30 * meses)).strftime("%Y-%m-%d")
        save_db(R_COMPANIES_INDEX, empresas); keys_db.remove(valid_key); save_db(R_KEYS_DB, keys_db)
        emit('licencia_renovada_ok', {'vencimiento': emp_obj['vencimiento']}, to=request.sid)
    else: emit('error_licencia', {'msg': "Error: Key inválida o no corresponde a esta empresa."}, to=request.sid)

@socketio.on('eliminar_empresa_master')
def eliminar_empresa_master(data):
    if session.get('empresa_id') == 'master':
        emp_id = data.get('id')
        if emp_id == 'master': return
        index_emp = load_db(R_COMPANIES_INDEX, []); index_emp = [e for e in index_emp if e.get('id') != emp_id]
        save_db(R_COMPANIES_INDEX, index_emp)
        c_dir = os.path.join(BASE_DIR, f"companies/{emp_id}")
        if os.path.exists(c_dir): shutil.rmtree(c_dir, ignore_errors=True)
        emit('lista_empresas_actualizada', index_emp)

@socketio.on('get_usuarios_admin')
def get_usuarios_admin():
    if session.get('role') in ['admin', 'creador']:
        usrs = []; usr_dir = os.path.join(get_company_dir(), "users")
        if os.path.exists(usr_dir):
            for f in os.listdir(usr_dir):
                if f.endswith('.json'):
                    data = load_db(os.path.join(usr_dir, f))
                    usrs.append({'nombre': data.get('nombre', f[:-5]), 'password': data.get('password', ''), 'role': data.get('role', 'user'), 'telefono': data.get('telefono', ''), 'correo': data.get('correo', ''), 'direccion': data.get('direccion', ''), 'modulos': data.get('modulos', {'archivos': True, 'punto_venta': True, 'contabilidad': False, 'configuracion': False, 'restaurante': False})})
        emit('lista_usuarios_admin', usrs, to=request.sid)

@socketio.on('crear_nuevo_usuario_sys')
def crear_nuevo_usuario_sys(data):
    if session.get('role') in ['admin', 'creador']:
        nom = data.get('nombre'); rol_asignado = data.get('role', 'user')
        if rol_asignado == 'creador' and session.get('empresa_id') != 'master': rol_asignado = 'admin'
        path = os.path.join(get_company_dir(), f"users/{nom}.json")
        if not os.path.exists(path):
            save_db(path, {"nombre": nom, "password": data.get('password'), "role": rol_asignado, "telefono": data.get('telefono', ''), "correo": data.get('correo', ''), "direccion": data.get('direccion', ''), "status": "activo", "notas": [], "prefs": {}, "modulos": {"archivos": True, "punto_venta": True, "contabilidad": False, "configuracion": False, "restaurante": False}})
            registrar_auditoria(session.get('usuario'), "Gestión Usuarios", f"Creó al usuario: {nom}"); get_usuarios_admin(); broadcast_chat_users(session.get('empresa_id', 'master'))

@socketio.on('editar_credenciales_usuario')
def editar_credenciales_usuario(data):
    if session.get('role') in ['admin', 'creador']:
        nom = data.get('nombre_original'); path = os.path.join(get_company_dir(), f"users/{nom}.json")
        if os.path.exists(path):
            u_data = load_db(path); u_data['nombre'] = data.get('nuevo_nombre', nom)
            u_data['telefono'] = data.get('telefono', u_data.get('telefono', '')); u_data['correo'] = data.get('correo', u_data.get('correo', '')); u_data['direccion'] = data.get('direccion', u_data.get('direccion', ''))
            if data.get('password'): u_data['password'] = data.get('password')
            if 'role' in data:
                rol_nuevo = data['role']
                if rol_nuevo == 'creador' and session.get('empresa_id') != 'master': rol_nuevo = 'admin'
                u_data['role'] = rol_nuevo
            if data.get('nuevo_nombre') != nom:
                new_path = os.path.join(get_company_dir(), f"users/{data.get('nuevo_nombre')}.json"); save_db(new_path, u_data); os.remove(path)
            else: save_db(path, u_data)
            registrar_auditoria(session.get('usuario'), "Gestión Usuarios", f"Editó perfil de: {nom}"); get_usuarios_admin(); broadcast_chat_users(session.get('empresa_id', 'master'))

@socketio.on('save_usuario_admin')
def save_usuario_admin(data):
    if session.get('role') in ['admin', 'creador']:
        target_user = data.get('nombre'); path = os.path.join(get_company_dir(), f"users/{target_user}.json")
        if os.path.exists(path):
            u_data = load_db(path)
            if 'role' in data: 
                rol_nuevo = data['role']
                if rol_nuevo == 'creador' and session.get('empresa_id') != 'master': rol_nuevo = 'admin'
                u_data['role'] = rol_nuevo
            if 'modulos' in data: u_data['modulos'] = data['modulos']
            save_db(path, u_data); registrar_auditoria(session.get('usuario'), "Permisos Usuario", f"Modificó accesos de: {target_user}"); get_usuarios_admin(); broadcast_chat_users(session.get('empresa_id', 'master'))

def broadcast_chat_users(emp_id):
    usr_dir = os.path.join(BASE_DIR, f"companies/{emp_id}/users")
    usrs_db = [load_db(os.path.join(usr_dir, f)) for f in os.listdir(usr_dir) if f.endswith('.json')] if os.path.exists(usr_dir) else []
    socketio.emit('usuarios_chat_actualizados', [u.get('nombre') for u in usrs_db if u.get('role') != 'baja'], room=emp_id)

@socketio.on('registrar_break_usuario')
def registrar_break(data):
    usr = session.get('usuario'); emp_id = session.get('empresa_id', 'master')
    if usr:
        motivo = data.get('motivo', 'Salida Corta'); usuarios_en_break[f"{emp_id}_{usr}"] = {"motivo": motivo, "hora_salida": datetime.now().strftime("%I:%M %p")}
        breaks_history = load_db(get_db_path("logs/breaks.json")); breaks_history.append({"usuario": usr, "motivo": motivo, "accion": "Salida", "fecha_hora": datetime.now().strftime("%Y-%m-%d %I:%M:%S %p")})
        save_db(get_db_path("logs/breaks.json"), breaks_history); registrar_auditoria(usr, "Estado Break", f"Salió a break por motivo: {motivo}")
        socketio.emit('actualizar_breaks_global', {k.split('_')[1]: v for k, v in usuarios_en_break.items() if k.startswith(f"{emp_id}_")}, room=emp_id)

@socketio.on('terminar_break_usuario')
def terminar_break():
    usr = session.get('usuario'); emp_id = session.get('empresa_id', 'master'); key = f"{emp_id}_{usr}"
    if key in usuarios_en_break:
        usuarios_en_break.pop(key, None)
        breaks_history = load_db(get_db_path("logs/breaks.json")); breaks_history.append({"usuario": usr, "accion": "Regreso", "fecha_hora": datetime.now().strftime("%Y-%m-%d %I:%M:%S %p")})
        save_db(get_db_path("logs/breaks.json"), breaks_history); registrar_auditoria(usr, "Estado Activo", "Regresó de su break.")
        socketio.emit('actualizar_breaks_global', {k.split('_')[1]: v for k, v in usuarios_en_break.items() if k.startswith(f"{emp_id}_")}, room=emp_id)

@socketio.on('guardar_preferencias_usuario')
def guardar_prefs_usr(data):
    if session.get('usuario'):
        path = os.path.join(get_company_dir(), f"users/{session['usuario']}.json"); u_d = load_db(path, {})
        if 'prefs' not in u_d: u_d['prefs'] = {}
        u_d['prefs'].update(data); save_db(path, u_d); socketio.emit('prefs_actualizadas', u_d['prefs'], room=f"{session.get('empresa_id', 'master')}_{session['usuario']}")

@socketio.on('solicitar_historial_chat')
def solicitar_historial_chat(data):
    usr1 = session.get('usuario'); conv = data.get('conversacion'); offset = int(data.get('offset', 0)); limit = 10
    h_chat = load_db(get_db_path("chat_logs/memoria.json"))
    if conv == 'GENERAL': msgs = [m for m in h_chat if m.get('destino') == 'GENERAL' and usr1 not in m.get('oculto_para', [])]
    else: msgs = [m for m in h_chat if ((m.get('emisor') == usr1 and m.get('destino') == conv) or (m.get('emisor') == conv and m.get('destino') == usr1)) and usr1 not in m.get('oculto_para', [])]
    total = len(msgs); msgs.reverse(); paginated = msgs[offset : offset + limit]; paginated.reverse()
    emit('historial_chat_recibido', {'conversacion': conv, 'mensajes': paginated, 'offset': offset, 'total': total}, to=request.sid)

@socketio.on('enviar_mensaje_chat')
def manejar_chat(data):
    emp_id = session.get('empresa_id', 'master')
    data['id'] = str(time.time()); data['ts'] = time.time(); data['hora'] = datetime.now().strftime("%I:%M %p"); data['fecha'] = datetime.now().strftime("%Y-%m-%d"); data['leido'] = False; data['oculto_para'] = []
    path = get_db_path("chat_logs/memoria.json"); h_chat = load_db(path); h_chat.append(data); save_db(path, h_chat); socketio.emit('recibir_mensaje_chat', data, room=emp_id)

@socketio.on('borrar_chat_privado')
def borrar_chat_privado(data):
    usr1 = session.get('usuario'); usr2 = data.get('otro_usuario'); path = get_db_path("chat_logs/memoria.json"); h_chat = load_db(path); nuevo_historial = []
    for m in h_chat:
        if (m.get('emisor') == usr1 and m.get('destino') == usr2) or (m.get('emisor') == usr2 and m.get('destino') == usr1):
            ocultos = m.get('oculto_para', [])
            if usr1 not in ocultos: ocultos.append(usr1); m['oculto_para'] = ocultos
            if usr2 not in m.get('oculto_para', []): nuevo_historial.append(m)
        else: nuevo_historial.append(m)
    save_db(path, nuevo_historial); emit('fuerza_recarga_chat', {'conversacion': usr2}, to=request.sid)

@socketio.on('borrar_chat_general')
def borrar_chat_general(data):
    if session.get('role') in ['admin', 'creador']:
        emp_id = session.get('empresa_id', 'master'); path = get_db_path("chat_logs/memoria.json"); h_chat = load_db(path)
        nuevo_historial = [m for m in h_chat if m.get('destino') != 'GENERAL' and m.get('emisor') != 'GENERAL']
        save_db(path, nuevo_historial); registrar_auditoria(session.get('usuario'), "Mantenimiento Chat", "Vació el historial del Chat General."); socketio.emit('fuerza_recarga_chat', {'conversacion': 'GENERAL'}, room=emp_id)

@socketio.on('eliminar_mensaje_chat')
def eliminar_msg_chat(data):
    emp_id = session.get('empresa_id', 'master'); usr1 = session.get('usuario'); msg_id = str(data.get('id')); path = get_db_path("chat_logs/memoria.json"); h_chat = load_db(path); target_conv = 'GENERAL'
    for m in h_chat:
        if str(m.get('id')) == msg_id: target_conv = 'GENERAL' if m.get('destino') == 'GENERAL' else (m.get('destino') if m.get('emisor') == usr1 else m.get('emisor')); break
    h_chat = [m for m in h_chat if str(m.get('id')) != msg_id]
    save_db(path, h_chat); socketio.emit('fuerza_recarga_chat', {'conversacion': target_conv}, room=emp_id)

@socketio.on('marcar_chat_leido')
def marcar_leido(data):
    usr = session.get('usuario'); conv = data.get('conversacion'); mod = False
    if not usr or not conv: return
    path = get_db_path("chat_logs/memoria.json"); h_chat = load_db(path)
    for m in h_chat:
        if m.get('destino') == (conv if conv == 'GENERAL' else usr) and m.get('emisor') != usr and not m.get('leido'): m['leido'] = True; mod = True
    if mod: save_db(path, h_chat)

@socketio.on('guardar_nota')
def guardar_nota(data):
    usr_actual = data.get('usuario', session.get('usuario'))
    if usr_actual:
        path = os.path.join(get_company_dir(), f"users/{usr_actual}.json"); u_d = load_db(path, {})
        n = {"id": int(time.time()), "asunto": data.get('asunto'), "info": data.get('info'), "fecha": datetime.now().strftime("%Y-%m-%d %I:%M %p")}
        if 'notas' not in u_d: u_d['notas'] = []
        u_d['notas'].append(n); save_db(path, u_d); socketio.emit('actualizar_notas', u_d['notas'], room=f"{session.get('empresa_id', 'master')}_{usr_actual}")

@socketio.on('eliminar_nota')
def eliminar_nota(data):
    usr_actual = data.get('usuario', session.get('usuario'))
    if usr_actual:
        path = os.path.join(get_company_dir(), f"users/{usr_actual}.json"); u_d = load_db(path, {})
        if 'notas' in u_d: u_d['notas'] = [n for n in u_d['notas'] if str(n.get('id')) != str(data.get('id'))]; save_db(path, u_d); socketio.emit('actualizar_notas', u_d['notas'], room=f"{session.get('empresa_id', 'master')}_{usr_actual}")

@socketio.on('enviar_alerta')
def manejar_alerta(data):
    usr_actual = data.get('usuario', session.get('usuario')); rol_actual = session.get('role', 'user')
    if rol_actual not in ['admin', 'creador']: data['destinatarios'] = [usr_actual]
    data.update({'id': str(time.time()), 'hora': datetime.now().strftime("%I:%M %p"), 'fecha_creacion': datetime.now().strftime("%Y-%m-%d"), 'atendido': False, 'emisor': usr_actual, 'aceptado_por': None})
    p = get_db_path("config/alertas.json"); alertas = load_db(p); alertas.append(data); save_db(p, alertas)
    emp_id = session.get('empresa_id', 'master'); socketio.emit('actualizar_alertas', alertas, room=emp_id); socketio.emit('recibir_alerta_sonido', data, room=emp_id)

@socketio.on('editar_alerta')
def editar_alerta(data):
    p = get_db_path("config/alertas.json"); alertas = load_db(p)
    for a in alertas:
        if str(a.get('id')) == str(data.get('alert_id')):
            if a.get('emisor') == session.get('usuario') or session.get('role') in ['admin', 'creador']: a['asunto'] = data.get('nuevo_asunto'); save_db(p, alertas); socketio.emit('actualizar_alertas', alertas, room=session.get('empresa_id', 'master'))
            break

@socketio.on('aceptar_tarea')
def aceptar_tarea(data):
    p = get_db_path("config/alertas.json"); alertas = load_db(p)
    for a in alertas:
        if str(a.get('id')) == str(data.get('alert_id')) and not a.get('aceptado_por'):
            a['aceptado_por'] = data.get('usuario', session.get('usuario')); a['hora_aceptado'] = datetime.now().strftime("%I:%M %p"); a['fecha_aceptado'] = datetime.now().strftime("%Y-%m-%d"); save_db(p, alertas); socketio.emit('actualizar_alertas', alertas, room=session.get('empresa_id', 'master')); break

@socketio.on('finalizar_tarea')
def finalizar_tarea(data):
    p = get_db_path("config/alertas.json"); alertas = load_db(p)
    for a in alertas:
        if str(a.get('id')) == str(data.get('alert_id')): a['atendido'] = True; a['hora_fin'] = datetime.now().strftime("%I:%M %p"); a['fecha_fin'] = datetime.now().strftime("%Y-%m-%d"); a['timestamp_fin'] = time.time()
    save_db(p, alertas); socketio.emit('actualizar_alertas', alertas, room=session.get('empresa_id', 'master'))

@socketio.on('eliminar_alerta')
def eliminar_alerta(data):
    p = get_db_path("config/alertas.json"); alertas = load_db(p); alertas = [x for x in alertas if str(x.get('id')) != str(data.get('alert_id'))]
    save_db(p, alertas); socketio.emit('actualizar_alertas', alertas, room=session.get('empresa_id', 'master'))

@socketio.on('guardar_boton_custom')
def guardar_boton_custom(data):
    if session.get('role') in ['admin', 'creador']:
        p = get_db_path("config/botones.json"); btns = load_db(p); btn_id = str(data.get('id', '')).replace('undefined', ''); actualizado = False
        if btn_id:
            for b in btns:
                if str(b.get('id', '')) == btn_id: b.update(data); actualizado = True; break
        if not actualizado:
            for b in btns:
                if b.get('nombre') == data.get('nombre'): b.update(data); b['id'] = b.get('id') or str(int(time.time() * 1000)); actualizado = True; break
        if not actualizado:
            if not data.get('id'): data['id'] = str(int(time.time() * 1000)); btns.append(data)
        save_db(p, btns); socketio.emit('actualizar_botones', btns, room=session.get('empresa_id', 'master'))

@socketio.on('eliminar_boton_custom')
def eliminar_boton_custom(data):
    if session.get('role') in ['admin', 'creador']:
        p = get_db_path("config/botones.json"); btns = load_db(p); btns = [b for b in btns if str(b.get('id', '')) != str(data.get('id', '')).replace('undefined', '')]
        save_db(p, btns); socketio.emit('actualizar_botones', btns, room=session.get('empresa_id', 'master'))

@socketio.on('actualizar_sys')
def act_sys(data):
    if session.get('role') in ['admin', 'creador']:
        p = get_db_path("config/sistema.json"); sys_c = load_db(p); sys_c.update(data); save_db(p, sys_c); socketio.emit('sys_actualizado', sys_c, room=session.get('empresa_id', 'master'))

if __name__ == '__main__':
    def start_server():
        print("\n\n" + "="*50)
        print("CISTek SERVER INICIADO - PUERTO 5001")
        print("El sistema está preparado para la red multi-empresa.")
        print("Para exponer el servidor al exterior, abre una nueva consola y ejecuta:")
        print("     ngrok http 5001")
        print("Copia la URL segura que te brinde NGROK.")
        print("="*50 + "\n\n")
        socketio.run(app, host='0.0.0.0', port=5001, debug=False, use_reloader=False)
        
    t = threading.Thread(target=start_server)
    t.daemon = True
    t.start()
    
    webview.create_window('ERP Corporativo - CISTek', 'http://localhost:5001', maximized=True)
    webview.start()