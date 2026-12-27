/**
 * 견주지 않는 이름 — 넣은 저장소의 이름이 아닐 것이 거의 분명한 것(라이브러리 · 프레임워크 · 운영체제의 이름)과,
 * 커밋하지 않는 것이 보통인 폴더. 모두 어림이고, 여기에 없는 이름은 '확인 안 됨'으로 남을 뿐 틀렸다고 하지 않습니다.
 */

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/))

/** 라이브러리 · 언어의 이름(소문자) */
const LIBRARY = words(`
  usestate useeffect usememo usecallback useref usecontext usereducer uselayouteffect usetransition usedeferredvalue useid usesyncexternalstore useimperativehandle useactionstate useoptimistic
  usequery usemutation usequeryclient useinfinitequery invalidatequeries setquerydata queryclient queryclientprovider usenavigate useparams uselocation usesearchparams userouter usepathname createroot
  createbrowserrouter routerprovider browserrouter forwardref createcontext suspense strictmode usedispatch useselector createslice configurestore redux
  getserversideprops getstaticprops getstaticpaths generatestaticparams generatemetadata nextresponse nextrequest
  addeventlistener removeeventlistener queryselector queryselectorall getelementbyid preventdefault stoppropagation localstorage sessionstorage settimeout setinterval cleartimeout clearinterval
  requestanimationframe console json promise formdata urlsearchparams abortcontroller xmlhttprequest websocket indexeddb innerhtml classname onclick onchange onsubmit typescript javascript postgresql mysql mongodb graphql github gitlab
  jwtservice restcontroller controlleradvice requestmapping getmapping postmapping putmapping deletemapping patchmapping requestbody pathvariable requestparam springbootapplication componentscan
  requiredargsconstructor noargsconstructor allargsconstructor dataintegrityviolationexception emptyresultdataaccessexception optimisticlockingfailureexception entitynotfoundexception illegalargumentexception
  illegalstateexception nullpointerexception runtimeexception ioexception nosuchelementexception methodargumentnotvalidexception constraintviolationexception accessdeniedexception responseentity
  jparepository crudrepository pagingandsortingrepository entitymanager entitymanagerfactory jdbctemplate resttemplate webclient restclient objectmapper transactiontemplate transactionmanager platformtransactionmanager
  joblauncher jobrepository stepbuilder jobbuilder applicationcontext applicationrunner commandlinerunner securityfilterchain userdetailsservice passwordencoder bcryptpasswordencoder
  threadlocal completablefuture executorservice localdatetime localdate zoneddatetime bigdecimal arraylist hashmap linkedhashmap concurrenthashmap stringbuilder optional springapplication mockmvc
  requires_new read_committed repeatable_read serializable optimistic_force_increment pessimistic_write read_uncommitted
  basemodel basesettings settingsconfigdict fastapi apirouter httpexception testclient sqlalchemy declarativebase sessionmaker create_engine mapped_column asyncsession lru_cache dataclass
  include_router create_app startproject startapp makemigrations collectstatic select_related prefetch_related modelserializer viewset get_queryset get_object_or_404 valueerror keyerror typeerror runtimeerror
  s3client dynamodbclient putobject getobject sendmessage createtransport sendmail bodyparser
  client_credentials authorization_code access_token refresh_token id_token grant_type redirect_uri client_id client_secret token_type expires_in response_type code_challenge code_verifier
  statefulset daemonset configmap deployment cronjob ingress serviceaccount persistentvolumeclaim imagepullpolicy loadbalancer clusterip nodeport
  snake_case camelcase pascalcase kebab_case screaming_snake_case uppercase lowercase created_at updated_at deleted_at
`)

/** 널리 쓰는 환경 변수와 상태 이름 */
const ENVIRONMENT = words(`
  java_home node_env node_options node_path spring_profiles_active spring_application_json java_opts java_tool_options gradle_user_home gradle_opts maven_opts maven_home android_home
  github_token github_actions github_sha github_ref gitlab_token ci_commit_sha ci_job_token docker_host docker_buildkit compose_project_name compose_file kubeconfig
  aws_access_key_id aws_secret_access_key aws_session_token aws_region aws_default_region aws_profile google_application_credentials azure_client_id azure_tenant_id azure_client_secret
  http_proxy https_proxy no_proxy ld_library_path lc_all lang_all pythonpath python_path pythonunbuffered pythondontwritebytecode virtual_env pip_index_url flask_app flask_env django_settings_module
  postgres_user postgres_password postgres_db pgpassword mysql_root_password mysql_database mysql_user mysql_password npm_token npm_config_registry user_agent home_dir xdg_config_home term_program
  accept_language set_cookie x_forwarded_for not_null primary_key foreign_key on_delete auto_increment for_update bad_request not_found internal_server_error unprocessable_entity
`)

/** Spring 이 설정 열쇠에서 지어 내는 환경 변수의 머리(SERVER_PORT ← server.port) */
const RELAXED = /^(?:spring|server|management|logging|eureka)_/

export function isKnownName(kind: string, nameKey: string): boolean {
  if (kind === 'env') return ENVIRONMENT.has(nameKey) || LIBRARY.has(nameKey) || RELAXED.test(nameKey)
  if (kind === 'function' || kind === 'class') return LIBRARY.has(nameKey)
  return false
}

const OUTPUT_DIRS = words(`
  node_modules dist build target out bin obj coverage .next .nuxt .output .svelte-kit .turbo .cache .parcel-cache __pycache__ .venv venv env .pytest_cache .mypy_cache .tox htmlcov .gradle .idea .vscode
  vendor logs log tmp temp .terraform storybook-static playwright-report test-results
`)

/** 빌드 결과나 커밋하지 않는 폴더 아래를 가리키는 길 */
export function isOutputPath(pathKey: string): boolean {
  const parts = pathKey.split('/').filter((part) => part !== '')
  return (pathKey.endsWith('/') ? parts : parts.slice(0, -1)).some((part) => OUTPUT_DIRS.has(part))
}

/** 자리만 다르고 어디에나 있는 파일 이름. 다른 폴더에 같은 이름이 있어도 '옮긴 파일'로 보지 않습니다 */
const ORDINARY_FILE = /^(?:index|main|app|config|settings|types?|utils?|helpers?|constants?|routes?|models?|views?|urls|admin|tests?|setup|page|layout|style|styles|readme|license|dockerfile|makefile|package|tsconfig|schema|application(?:-\w+)?|docker-compose|compose|requirements|pyproject|pom|build|settings|__init__|conftest|manage|mod|lib|openapi|swagger|values|chart|deployment|service|ingress|ci|deploy|env|\.\w[\w.]*)(?:\.[\w.]+)?$/i

export const isOrdinaryFile = (base: string): boolean => ORDINARY_FILE.test(base)

/** 여러 일에 두루 쓰는 설정 파일. 이것이 바뀌었다고 문서가 낡은 것은 아닙니다 */
const SHARED_CONFIG = /^(?:package(?:-lock)?\.json|pnpm-(?:lock|workspace)\.yaml|yarn\.lock|tsconfig[\w.-]*\.json|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|gradle\.properties|pom\.xml|go\.(?:mod|sum)|cargo\.(?:toml|lock)|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|dockerfile[\w.-]*|(?:docker-)?compose[\w.-]*\.ya?ml|makefile|\.[\w.-]+|composer\.json|gemfile)$/i

export const isSharedConfig = (base: string): boolean => SHARED_CONFIG.test(base)

/** .gitignore 의 줄로 만든 판정. 흔한 모양(*, **, ?, 앞뒤 빗금, !)만 봅니다. path 는 그 .gitignore 가 있는 폴더부터의 길 */
export function ignoreRules(text: string): (path: string) => boolean {
  const rules: Array<{ pattern: RegExp; allow: boolean }> = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const allow = line.startsWith('!')
    if (allow) line = line.slice(1)
    const dirOnly = line.endsWith('/')
    line = line.replace(/\/+$/, '')
    const anchored = line.includes('/')
    line = line.replace(/^\/+/, '')
    if (line === '' || line.length > 300) continue
    const body = line
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*|\?/g, (mark) => (mark === '**/' ? '(?:.*/)?' : mark === '**' ? '.*' : mark === '*' ? '[^/]*' : '[^/]'))
    try {
      rules.push({ pattern: new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}${dirOnly ? '/' : '(?:/|$)'}`, 'i'), allow })
    } catch {
      // 읽을 수 없는 모양의 줄은 건너뜁니다.
    }
  }
  return (path) => {
    let hit = false
    for (const rule of rules) if (rule.pattern.test(path)) hit = !rule.allow
    return hit
  }
}
